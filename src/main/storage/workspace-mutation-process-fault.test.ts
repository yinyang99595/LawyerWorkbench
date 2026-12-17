import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseConnection } from '../database/database-connection';
import { LocalFileStorageService } from './file-storage-service';
import { StorageMutationJournal } from './storage-mutation-journal';
import { WorkspaceAttachmentIntegrityService } from './workspace-attachment-integrity';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';
import { WorkspaceMutationCoordinator, type MutationCheckpoint } from './workspace-mutation-coordinator';

const roots: string[] = [];
const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe.runIf(process.platform === 'win32')('WorkspaceMutationCoordinator independent process termination', () => {
  it.each([
    ['create', 'COPY_PENDING'],
    ['create', 'AFTER_FILE_COPY'],
    ['create', 'FILE_ACTIVE'],
    ['delete', 'FILE_IN_TRASH'],
    ['restore', 'FILE_ACTIVE'],
    ['create', 'DB_COMMIT_PENDING'],
    ['create', 'DB_COMMITTED'],
    ['create', 'COMPLETED'],
    ['create', 'AFTER_COMPLETED_BEFORE_REMOVE']
  ] satisfies Array<['create' | 'delete' | 'restore', MutationCheckpoint]>)('recovers %s after SIGKILL at %s', async (mode, checkpoint) => {
    const root = await mkdtemp(join(tmpdir(), 'plw-process-fault-'));
    roots.push(root);
    const child = spawn(
      process.execPath,
      [join(process.cwd(), 'node_modules', 'vite-node', 'vite-node.mjs'), join(process.cwd(), 'src', 'test-fixtures', 'mutation-crash-fixture.ts')],
      {
        cwd: process.cwd(),
        env: { ...process.env, PLW_CRASH_ROOT: root, PLW_CRASH_MODE: mode, PLW_CRASH_CHECKPOINT: checkpoint },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      }
    );
    const stderr: Buffer[] = [];
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));
    const [code] = await waitForChildExit(child);
    expect(code, Buffer.concat(stderr).toString('utf8')).not.toBe(0);
    expect(await readFile(join(root, 'checkpoint-reached.txt'), 'utf8')).toBe(checkpoint);

    const gate = new WorkspaceMaintenanceGate();
    const databasePath = join(root, 'data', 'workbench.db');
    const database = new DatabaseConnection(databasePath, undefined, undefined, gate);
    const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
    const journal = new StorageMutationJournal(join(root, '.maintenance'));
    const coordinator = new WorkspaceMutationCoordinator(workspaceId, database, files, journal);
    await gate.withExclusive(() => coordinator.recoverPending(databasePath));
    await new WorkspaceAttachmentIntegrityService(files).verify(databasePath);
    expect(await journal.scan()).toEqual([]);
    await expect(access(join(root, 'checkpoint-reached.txt'))).resolves.toBeUndefined();
  }, 30_000);
});

function waitForChildExit(child: ReturnType<typeof spawn>): Promise<[number | null, NodeJS.Signals | null]> {
  return new Promise((resolveExit, rejectExit) => {
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      rejectExit(new Error('fault-injection child did not reach its checkpoint within 20 seconds'));
    }, 20_000);
    child.once('exit', (exitCode, signal) => {
      clearTimeout(timeout);
      resolveExit([exitCode, signal]);
    });
  });
}
