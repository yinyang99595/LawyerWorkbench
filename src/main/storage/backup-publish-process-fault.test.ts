import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseConnection } from '../database/database-connection';
import { BackupService, type BackupFaultPoint } from './backup-service';
import { LocalFileStorageService } from './file-storage-service';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe.runIf(process.platform === 'win32')('BackupService publication process termination', () => {
  it.each(['BEFORE_PUBLISH', 'AFTER_PUBLISH'] satisfies BackupFaultPoint[])('preserves publication invariant after SIGKILL at %s', async (checkpoint) => {
    const root = await mkdtemp(join(tmpdir(), 'plw-backup-publish-fault-'));
    roots.push(root);
    const child = spawn(
      process.execPath,
      [join(process.cwd(), 'node_modules', 'vite-node', 'vite-node.mjs'), join(process.cwd(), 'src', 'test-fixtures', 'backup-publish-crash-fixture.ts')],
      {
        cwd: process.cwd(),
        env: { ...process.env, PLW_BACKUP_CRASH_ROOT: root, PLW_BACKUP_CRASH_CHECKPOINT: checkpoint },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      }
    );
    const stderr: Buffer[] = [];
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));
    const code = await waitForChildExit(child);
    expect(code, Buffer.concat(stderr).toString('utf8')).not.toBe(0);
    expect(await readFile(join(root, 'checkpoint-reached.txt'), 'utf8')).toBe(checkpoint);
    const formal = (await readdir(join(root, 'backups'))).filter((name) => name.endsWith('.plwbackup'));

    if (checkpoint === 'BEFORE_PUBLISH') {
      expect(formal).toEqual([]);
    } else {
      expect(formal).toHaveLength(1);
      const gate = new WorkspaceMaintenanceGate();
      const database = new DatabaseConnection(join(root, 'data', 'workbench.db'), undefined, undefined, gate);
      const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
      const backups = new BackupService(root, database, undefined, gate, { files });
      await expect(backups.verifyBackup(join(root, 'backups', formal[0]!))).resolves.toMatchObject({
        manifest: { backupFormatVersion: 2 }
      });
    }
  }, 30_000);
});

function waitForChildExit(child: ReturnType<typeof spawn>): Promise<number | null> {
  return new Promise((resolveExit, rejectExit) => {
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      rejectExit(new Error('backup fault-injection child did not reach its checkpoint within 20 seconds'));
    }, 20_000);
    child.once('exit', (code) => {
      clearTimeout(timeout);
      resolveExit(code);
    });
  });
}
