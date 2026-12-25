import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const checkScript = join(repoRoot, 'scripts', 'check-release-routing.ps1');
const packageScript = join(repoRoot, 'scripts', 'package-windows.ps1');

interface CheckResult {
  status: number;
  stdout: string;
  stderr: string;
}

function runCheck(args: string[]): CheckResult {
  try {
    const stdout = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', checkScript, ...args],
      { encoding: 'utf8', cwd: repoRoot }
    );
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return {
      status: failure.status ?? 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? ''
    };
  }
}

function runPackage(script: string, args: string[]): CheckResult {
  try {
    const stdout = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
      { encoding: 'utf8', cwd: repoRoot }
    );
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return {
      status: failure.status ?? 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? ''
    };
  }
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

function createRepo(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'plw-routing-'));
  const repo = join(dir, name);
  mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-b', 'main']);
  git(repo, ['-c', 'user.email=route-test@example.invalid', '-c', 'user.name=route-test', 'commit', '--allow-empty', '-m', 'init']);
  return repo;
}

function parsePlan(stdout: string): Record<string, unknown> {
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start < 0 || end < start) {
    throw new Error(`前置校验未输出 JSON:\n${stdout}`);
  }
  return JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>;
}

const isWindows = process.platform === 'win32';
const hasGit = isWindows && existsSync(join(repoRoot, 'scripts', 'check-release-routing.ps1'));

describe.skipIf(!hasGit)('发布路由解析', () => {
  it('主工作树:发布根目录解析到主工作树同级目录', () => {
    const repo = createRepo('repo');
    const result = runCheck(['-RepoRoot', repo, '-Version', '0.9.9']);
    expect(result.status).toBe(0);
    const plan = parsePlan(result.stdout);
    expect(plan.releaseRoot).toBe(resolve(repo, '..'));
    expect(plan.releaseDir).toBe(join(resolve(repo, '..'), 'LawyerWorkbench-Releases', '0.9.9'));
  }, 30000);

  it('仓库内嵌套 worktree:发布根目录仍解析到主工作树同级目录(旧逻辑会落进 .worktrees)', () => {
    const repo = createRepo('repo');
    const nested = join(repo, '.worktrees', 'wt');
    git(repo, ['worktree', 'add', '-b', 'wt', nested]);

    const result = runCheck(['-RepoRoot', nested, '-Version', '0.9.9']);
    expect(result.status).toBe(0);
    const plan = parsePlan(result.stdout);
    expect(plan.mainWorkTree).toBe(resolve(repo));
    expect(plan.releaseRoot).toBe(resolve(repo, '..'));

    // 旧推导方式:工作树父目录 -> 落进仓库内部的 .worktrees
    const legacy = resolve(nested, '..');
    expect(legacy).not.toBe(plan.releaseRoot);
  }, 30000);

  it('仓库外 worktree:发布根目录与主工作树同级目录一致', () => {
    const repo = createRepo('repo');
    const dir = resolve(repo, '..');
    const external = join(dir, 'external-wt');
    git(repo, ['worktree', 'add', '-b', 'external', external]);

    const result = runCheck(['-RepoRoot', external, '-Version', '0.9.9']);
    expect(result.status).toBe(0);
    const plan = parsePlan(result.stdout);
    expect(plan.releaseRoot).toBe(dir);
  }, 30000);

  it('无效输入:非 Git 目录明确失败并给出可理解错误', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plw-routing-invalid-'));
    const result = runCheck(['-RepoRoot', dir, '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('不是可用的 Git 仓库');
  }, 30000);

  it('已有发布件:明确拒绝覆盖', () => {
    const repo = createRepo('repo');
    const versionDir = join(resolve(repo, '..'), 'LawyerWorkbench-Releases', '0.9.9');
    mkdirSync(versionDir, { recursive: true });
    writeFileSync(join(versionDir, 'LawyerWorkbench-Setup-0.9.9.exe'), 'placeholder');

    const result = runCheck(['-RepoRoot', repo, '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('不会被覆盖');
  }, 30000);

  it('显式发布根目录:指向仓库内部时拒绝', () => {
    const repo = createRepo('repo');
    mkdirSync(join(repo, 'release'), { recursive: true });
    const result = runCheck(['-RepoRoot', repo, '-ReleaseRoot', join(repo, 'release'), '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('位于仓库内部');
  }, 30000);

  it('显式发布根目录:指向外部目录时采用该目录', () => {
    const repo = createRepo('repo');
    const explicit = mkdtempSync(join(tmpdir(), 'plw-routing-explicit-'));
    const result = runCheck(['-RepoRoot', repo, '-ReleaseRoot', explicit, '-Version', '0.9.9']);
    expect(result.status).toBe(0);
    const plan = parsePlan(result.stdout);
    expect(plan.releaseRoot).toBe(resolve(explicit));
  }, 30000);

  it('显式输出路径:目录不存在时给出可理解错误', () => {
    const repo = createRepo('repo');
    const result = runCheck([
      '-RepoRoot', repo,
      '-Version', '0.9.9',
      '-OutputPath', join(resolve(repo, '..'), 'missing-dir', 'setup.exe')
    ]);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('目录不存在');
  }, 30000);

  it('默认打包流程接入前置校验,且不降低既有保护', () => {
    const packaging = execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Content -Raw -LiteralPath '${packageScript}'`], {
      encoding: 'utf8'
    });
    expect(packaging).toContain('release-routing.ps1');
    expect(packaging).toContain('Assert-PlwReleaseRouting');
    // 既有保护仍在:版本一致性、路径安全断言、不覆盖已有发布件、哈希校验
    expect(packaging).toContain('Application version mismatch');
    expect(packaging).toContain('Assert-ReleaseLocation');
    expect(packaging).toContain('Existing release will not be overwritten');
    expect(packaging).toContain('Release verification failed');
    expect(packaging).toContain('.sha256');
  }, 30000);
});

describe.skipIf(!hasGit)('发布路由:工作树边界回归', () => {
  function createJunction(link: string, target: string): void {
    execFileSync('cmd.exe', ['/c', 'mklink', '/J', link, target], { encoding: 'utf8' });
  }

  it('显式发布根目录指向 Git 主工作树时拒绝(从嵌套 worktree 运行)', () => {
    const repo = createRepo('repo');
    const nested = join(repo, '.worktrees', 'wt');
    git(repo, ['worktree', 'add', '-b', 'wt', nested]);

    const result = runCheck(['-RepoRoot', nested, '-ReleaseRoot', repo, '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('位于仓库内部');
  }, 30000);

  it('显式发布根目录等于仓库目录本身时拒绝(目录自身视为内部)', () => {
    const repo = createRepo('repo');
    const result = runCheck(['-RepoRoot', repo, '-ReleaseRoot', repo, '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('位于仓库内部');
  }, 30000);

  it('显式发布根目录指向其他已登记 worktree 时拒绝', () => {
    const repo = createRepo('repo');
    const external = join(resolve(repo, '..'), 'external-wt');
    git(repo, ['worktree', 'add', '-b', 'external', external]);

    const result = runCheck(['-RepoRoot', repo, '-ReleaseRoot', external, '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('位于仓库内部');
  }, 30000);

  it('目录联接点指向仓库内部时拒绝(按真实写入位置判断)', () => {
    const repo = createRepo('repo');
    const linkDir = mkdtempSync(join(tmpdir(), 'plw-routing-link-'));
    const link = join(linkDir, 'link-to-repo');
    createJunction(link, repo);

    const result = runCheck(['-RepoRoot', repo, '-ReleaseRoot', link, '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('位于仓库内部');
  }, 30000);

  it('显式输出路径位于主工作树内部时拒绝(检查实际输出位置)', () => {
    const repo = createRepo('repo');
    const nested = join(repo, '.worktrees', 'wt');
    git(repo, ['worktree', 'add', '-b', 'wt', nested]);
    const target = join(repo, 'out', 'setup.exe');
    mkdirSync(join(repo, 'out'), { recursive: true });

    const result = runCheck(['-RepoRoot', nested, '-OutputPath', target, '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('位于仓库内部');
  }, 30000);

  it('已有校验文件(.sha256)时拒绝覆盖', () => {
    const repo = createRepo('repo');
    const versionDir = join(resolve(repo, '..'), 'LawyerWorkbench-Releases', '0.9.9');
    mkdirSync(versionDir, { recursive: true });
    writeFileSync(join(versionDir, 'LawyerWorkbench-Setup-0.9.9.exe.sha256'), 'placeholder');

    const result = runCheck(['-RepoRoot', repo, '-Version', '0.9.9']);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('不会被覆盖');
  }, 30000);

  it('默认打包流程行为:非法发布根目录时在构建前失败且不产生任何文件', () => {
    const repo = createRepo('repo');
    mkdirSync(join(repo, 'src', 'shared'), { recursive: true });
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ version: '0.9.9' }));
    writeFileSync(
      join(repo, 'src', 'shared', 'application-identity.ts'),
      "export const APPLICATION_VERSION = '0.9.9';\n"
    );
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    copyFileSync(join(repoRoot, 'scripts', 'package-windows.ps1'), join(repo, 'scripts', 'package-windows.ps1'));
    copyFileSync(join(repoRoot, 'scripts', 'release-routing.ps1'), join(repo, 'scripts', 'release-routing.ps1'));

    const releaseDir = join(repo, 'release');
    mkdirSync(releaseDir, { recursive: true });

    const result = runPackage(join(repo, 'scripts', 'package-windows.ps1'), ['-ReleaseRoot', releaseDir]);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('位于仓库内部');
    // 构建前失败:不产生发布目录、暂存目录或安装包
    expect(existsSync(join(releaseDir, 'LawyerWorkbench-Releases'))).toBe(false);
    expect(existsSync(join(releaseDir, 'LawyerWorkbench-Releases', '0.9.9', 'LawyerWorkbench-Setup-0.9.9.exe'))).toBe(false);
    expect(readdirSync(releaseDir)).toEqual([]);
    // 构建暂存目录也不应被创建
    expect(existsSync(join(repo, 'release', 'plw-pack-'))).toBe(false);
    expect(readdirSync(repo).some((entry) => entry.startsWith('plw-pack-'))).toBe(false);
  }, 30000);
});