import type { BrowserWindow, Dialog } from 'electron';
import { expect, it, vi } from 'vitest';
import { backupFailureMessage, runRestoreDialog } from './backup-dialog';
import type { BackupService } from './backup-service';

it.each([[0, 0], [1, 0], [1, 1]])('requires both native confirmations (%i, %i)', async (first, second) => {
  const window = { setEnabled: vi.fn(), isDestroyed: () => false } as unknown as BrowserWindow;
  const showMessageBox = vi.fn().mockResolvedValueOnce({ response: first }).mockResolvedValueOnce({ response: second });
  const dialog = { showOpenDialog: async () => ({ filePaths: ['test.plwbackup'] }), showMessageBox } as unknown as Dialog;
  const manifest = { createdAt: new Date().toISOString(), entries: [] };
  const restoreBackup = vi.fn();
  const service = { verifyBackup: async () => ({ manifest }), restoreBackup } as unknown as BackupService;
  const quit = vi.fn();
  const approved = first === 1 && second === 1;
  expect(await runRestoreDialog(window, dialog, service, 'backups', quit)).toBe(approved);
  expect(restoreBackup).toHaveBeenCalledTimes(approved ? 1 : 0);
  expect(quit).toHaveBeenCalledTimes(approved ? 1 : 0);
  if (approved) expect(restoreBackup).toHaveBeenCalledWith('test.plwbackup', true, manifest);
});

it('maps storage errors without showing private paths', () => {
  expect(backupFailureMessage(new Error('ENOSPC: private'))).toContain('磁盘空间不足');
  expect(backupFailureMessage(new Error('EACCES: private'))).not.toContain('private');
});
