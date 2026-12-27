import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));

interface NsisConfig {
  include?: string;
  deleteAppDataOnUninstall?: boolean;
}

interface PackageConfig {
  build?: { nsis?: NsisConfig };
}

describe('uninstaller data-retention notice', () => {
  it('keeps user data and tells the user where it is kept', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as PackageConfig;
    expect(pkg.build?.nsis?.deleteAppDataOnUninstall).toBe(false);
    expect(pkg.build?.nsis?.include).toBe('build/installer.nsh');

    const installer = readFileSync(join(repoRoot, 'build', 'installer.nsh'), 'utf8');
    expect(installer).toContain('!macro customUnWelcomePage');
    expect(installer).toContain('!macro customUninstallPage');
    expect(installer).toContain('不会删除您的用户数据');
    // installer.nsh 用 NSIS 的 `$\r$\n` 把数据目录拆成两行，避免长路径在向导页被截断；
    // 维护该写法时不得回退成单行，同时保留 $APPDATA 与 personal-lawyer-workbench 两个关键片段。
    const wrappedDataPath = '$APPDATA\\$\\r$\\npersonal-lawyer-workbench';
    expect(installer).toContain(wrappedDataPath);
    expect(installer.split(wrappedDataPath).length - 1).toBe(2); // 卸载欢迎页与完成页各提示一次
    expect(installer).not.toContain('$APPDATA\\personal-lawyer-workbench');
    expect(installer).toContain('!insertmacro MUI_UNPAGE_WELCOME');
  });
});
