import type { BrowserWindow, Dialog } from 'electron';
import { basename } from 'node:path';
import type { BackupService } from './backup-service';

export function backupFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (/已验证并发布/.test(message)) return '备份已保存并通过校验，但临时文件清理失败。';
  if (/ENOSPC|磁盘空间/.test(message)) return '磁盘空间不足，请释放空间后重新备份。';
  if (/EPERM|EACCES|EBUSY/.test(message)) return '无法读写备份文件，请检查权限或关闭占用文件的程序。';
  if (/暂存|发生变化/.test(message)) return '文件正在上传或修改，请等待操作完成后重试。';
  if (/附件|清单|损坏|校验/.test(message)) return '备份完整性校验失败，请检查附件是否缺失或损坏。';
  return '创建备份失败，请检查数据目录、磁盘空间和写入权限。';
}

export async function runRestoreDialog(
  window: BrowserWindow, dialog: Dialog, backups: BackupService, folder: string, quit: () => void
): Promise<boolean> {
  const selection = await dialog.showOpenDialog(window, {
    title: '选择可信的本地备份', defaultPath: folder, properties: ['openFile'],
    filters: [{ name: '工作台备份', extensions: ['plwbackup'] }]
  });
  const path = selection.filePaths[0];
  if (selection.canceled || !path) return false;
  const { manifest } = await backups.verifyBackup(path);
  const detail = [basename(path), new Date(manifest.createdAt).toLocaleString('zh-CN'),
    manifest.entries.length + ' 项数据', 'workspaceId' in manifest ? '工作区 ' + manifest.workspaceId : '旧版备份，无法核对工作区身份。'
  ].join('\n');
  for (const [message, button] of [
    ['请核对要恢复的备份，确认来源可信。', '继续'],
    ['确定覆盖当前工作区吗？', '自动备份并覆盖恢复']
  ] as const) {
    const answer = await dialog.showMessageBox(window, {
      type: 'warning', message, buttons: ['取消', button], defaultId: 0, cancelId: 0,
      detail: detail + '\n当前数据库、附件和设置将被替换，备份后的更改将不再显示。恢复前会自动备份当前数据，失败将停止覆盖。恢复成功后应用将退出。'
    });
    if (answer.response !== 1) return false;
  }
  window.setEnabled(false);
  try {
    await backups.restoreBackup(path, true, manifest);
  } catch (error) {
    if (!window.isDestroyed()) window.setEnabled(true);
    if (error instanceof Error && /^(恢复前自动备份失败|恢复失败，已回滚|回滚未完成|确认后备份|所选备份|备份版本|备份解压)/.test(error.message)) throw error;
    throw new Error('恢复未完成，请检查备份完整性、版本及磁盘空间。');
  }
  try {
    if (!window.isDestroyed()) {
      window.setEnabled(true);
      await dialog.showMessageBox(window, {
        type: 'info', message: '恢复成功。恢复前的自动备份已保留在本地备份目录。请重新打开应用。', buttons: ['退出']
      });
    }
  } finally {
    quit();
  }
  return true;
}
