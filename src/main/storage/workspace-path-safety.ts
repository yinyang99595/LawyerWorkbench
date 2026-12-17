import { execFile } from 'node:child_process';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface WorkspacePathSafetyPolicy {
  validateExisting(path: string): Promise<string>;
  validateForCreation(path: string): Promise<string>;
}

export interface WindowsAclInspection {
  ownerSid: string;
  currentUserSid: string;
  broadWriteAllowed: boolean;
  reparsePoint: boolean;
}

export interface WindowsAclInspector {
  inspect(path: string): Promise<WindowsAclInspection>;
}

export class WorkspacePathSafetyError extends Error {}

export class WindowsWorkspacePathSafety implements WorkspacePathSafetyPolicy {
  public constructor(
    private readonly installDirectory: string | null,
    private readonly aclInspector: WindowsAclInspector = new PowerShellWindowsAclInspector()
  ) {}

  public async validateExisting(path: string): Promise<string> {
    const normalized = normalizeAbsolute(path);
    await assertNotRootOrInstallDirectory(normalized, this.installDirectory);
    await assertNoReparsePointInExistingSegments(normalized);
    const canonical = await realpath(normalized);
    await assertStableHandleIdentity(canonical);
    await this.assertSafeAcl(canonical);
    return resolve(canonical);
  }

  public async validateForCreation(path: string): Promise<string> {
    const normalized = normalizeAbsolute(path);
    await assertNotRootOrInstallDirectory(normalized, this.installDirectory);
    const ancestor = await nearestExistingAncestor(normalized);
    await assertNoReparsePointInExistingSegments(ancestor);
    const canonicalAncestor = await realpath(ancestor);
    await assertStableHandleIdentity(canonicalAncestor);
    await this.assertSafeAcl(canonicalAncestor);
    return resolve(canonicalAncestor, relative(ancestor, normalized));
  }

  private async assertSafeAcl(path: string): Promise<void> {
    if (process.platform !== 'win32') {
      return;
    }
    let inspection: WindowsAclInspection;
    try {
      inspection = await this.aclInspector.inspect(path);
    } catch {
      throw new WorkspacePathSafetyError('无法确认工作区目录的 Windows 所有者和访问权限。');
    }
    if (inspection.reparsePoint) {
      throw new WorkspacePathSafetyError('工作区路径包含 Windows reparse point。');
    }
    if (inspection.ownerSid !== inspection.currentUserSid) {
      throw new WorkspacePathSafetyError('工作区目录不属于当前 Windows 用户。');
    }
    if (inspection.broadWriteAllowed) {
      throw new WorkspacePathSafetyError('工作区目录允许其他普通 Windows 用户写入。');
    }
  }
}

export class PowerShellWindowsAclInspector implements WindowsAclInspector {
  public async inspect(path: string): Promise<WindowsAclInspection> {
    const script = [
      "$ErrorActionPreference='Stop'",
      '$target=$env:PLW_ACL_TARGET',
      '$item=Get-Item -LiteralPath $target -Force',
      '$acl=[System.IO.Directory]::GetAccessControl($target)',
      '$sidType=[System.Security.Principal.SecurityIdentifier]',
      '$owner=$acl.GetOwner($sidType).Value',
      '$current=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
      "$broad=@('S-1-1-0','S-1-5-11','S-1-5-32-545')",
      '$unsafe=$false',
      'foreach($rule in $acl.GetAccessRules($true,$true,$sidType)){',
      "if($broad -contains $rule.IdentityReference.Value -and $rule.AccessControlType -eq 'Allow' -and ($rule.FileSystemRights.ToString() -match 'Write|Modify|FullControl|CreateFiles|CreateDirectories|Delete')){$unsafe=$true}",
      '}',
      "$result=[pscustomobject]@{ownerSid=$owner;currentUserSid=$current;broadWriteAllowed=$unsafe;reparsePoint=[bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)}",
      '$result | ConvertTo-Json -Compress'
    ].join(';');
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 10_000,
      env: { ...process.env, PLW_ACL_TARGET: path }
    });
    return parseAclInspection(stdout);
  }
}

function parseAclInspection(value: string): WindowsAclInspection {
  const parsed: unknown = JSON.parse(value.trim());
  if (
    typeof parsed !== 'object' || parsed === null ||
    !('ownerSid' in parsed) || typeof parsed.ownerSid !== 'string' ||
    !('currentUserSid' in parsed) || typeof parsed.currentUserSid !== 'string' ||
    !('broadWriteAllowed' in parsed) || typeof parsed.broadWriteAllowed !== 'boolean' ||
    !('reparsePoint' in parsed) || typeof parsed.reparsePoint !== 'boolean'
  ) {
    throw new WorkspacePathSafetyError('Windows ACL 检查结果无效。');
  }
  return {
    ownerSid: parsed.ownerSid,
    currentUserSid: parsed.currentUserSid,
    broadWriteAllowed: parsed.broadWriteAllowed,
    reparsePoint: parsed.reparsePoint
  };
}

function normalizeAbsolute(path: string): string {
  if (!isAbsolute(path)) {
    throw new WorkspacePathSafetyError('工作区路径必须是绝对路径。');
  }
  return resolve(path);
}

async function assertNotRootOrInstallDirectory(path: string, installDirectory: string | null): Promise<void> {
  if (path === parse(path).root) {
    throw new WorkspacePathSafetyError('不能将磁盘根目录作为工作区。');
  }
  if (installDirectory && isWithin(resolve(installDirectory), path)) {
    throw new WorkspacePathSafetyError('工作区不能位于应用安装目录中。');
  }
}

async function assertNoReparsePointInExistingSegments(path: string): Promise<void> {
  const root = parse(path).root;
  const parts = relative(root, path).split(sep).filter(Boolean);
  let current = root;
  for (const part of parts) {
    current = resolve(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        throw new WorkspacePathSafetyError('工作区路径包含符号链接或目录联接。');
      }
    } catch (error) {
      if (isMissingFile(error)) {
        break;
      }
      throw error;
    }
  }
}

type Identity = { dev: bigint; ino: bigint };

export function matchesWindowsVolume(before: Identity, opened: Identity, after: Identity, root: Identity, reopened: Identity): boolean {
  return before.dev === 0n && after.dev === 0n && root.dev !== 0n &&
    opened.dev === root.dev && reopened.dev === root.dev && before.ino !== 0n &&
    before.ino === opened.ino && opened.ino === after.ino && after.ino === reopened.ino;
}

async function readHandle(path: string) {
  const handle = await open(path, 'r');
  try {
    return await handle.stat({ bigint: true });
  } finally {
    await handle.close();
  }
}

async function assertStableHandleIdentity(path: string): Promise<void> {
  const before = await lstat(path, { bigint: true });
  const changed = () => new WorkspacePathSafetyError('工作区路径在安全检查期间发生变化。');
  if (before.isSymbolicLink()) throw changed();
  let handle;
  try {
    handle = await open(path, 'r');
  } catch (error) {
    if (process.platform !== 'win32' || before.dev === 0n || !before.isDirectory() || !isDirectoryHandleLimitation(error)) {
      throw error;
    }
    const after = await lstat(path, { bigint: true });
    if (after.isSymbolicLink() || before.dev !== after.dev || before.ino !== after.ino) throw changed();
    return;
  }
  try {
    const opened = await handle.stat({ bigint: true });
    // Electron 35 on Windows can omit the volume serial from path-based stats.
    if (process.platform === 'win32' && before.dev === 0n) {
      const root = await readHandle(parse(path).root);
      await assertNoReparsePointInExistingSegments(path);
      const reopened = await readHandle(path);
      const after = await lstat(path, { bigint: true });
      if (after.isSymbolicLink() || !matchesWindowsVolume(before, opened, after, root, reopened)) throw changed();
    } else {
      const after = await lstat(path, { bigint: true });
      if (after.isSymbolicLink() || before.dev !== opened.dev || before.ino !== opened.ino ||
          before.dev !== after.dev || before.ino !== after.ino) throw changed();
    }
  } finally {
    await handle.close();
  }
}

async function nearestExistingAncestor(path: string): Promise<string> {
  let current = path;
  while (true) {
    try {
      await lstat(current);
      return current;
    } catch (error) {
      if (!isMissingFile(error)) {
        throw error;
      }
      const parent = dirname(current);
      if (parent === current) {
        throw new WorkspacePathSafetyError('工作区路径没有可验证的父目录。');
      }
      current = parent;
    }
  }
}

function isWithin(parent: string, candidate: string): boolean {
  const difference = relative(parent, candidate);
  return difference === '' || (!difference.startsWith('..') && !isAbsolute(difference));
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function isDirectoryHandleLimitation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error.code === 'EPERM' || error.code === 'EACCES');
}
