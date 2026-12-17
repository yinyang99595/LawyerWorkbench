import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseConnection } from '../database/database-connection';
import { LocalFileStorageService } from './file-storage-service';
import { StorageMutationJournal } from './storage-mutation-journal';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';
import { WorkspaceMutationCoordinator } from './workspace-mutation-coordinator';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('LocalFileStorageService', () => {
  it('stores, hashes, deletes, restores and purges controlled files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-files-'));
    temporaryDirectories.push(directory);
    const sourcePath = join(directory, '原告起诉状最终版.pdf');
    const contents = Buffer.from('confidential source material');
    await writeFile(sourcePath, contents);
    const files = new LocalFileStorageService(join(directory, 'vault'));

    const stored = await files.saveFromPath(sourcePath, 'application/pdf');
    expect(stored.originalName).toBe('原告起诉状最终版.pdf');
    expect(stored.sha256).toBe(createHash('sha256').update(contents).digest('hex'));
    expect(await files.read(stored.storageKey)).toEqual(contents);
    expect(await files.getMetadata(stored.storageKey)).toMatchObject({ size: contents.length, sha256: stored.sha256 });

    await files.delete(stored.storageKey);
    expect(await files.exists(stored.storageKey)).toBe(false);
    await files.restore(stored.storageKey);
    expect(await files.exists(stored.storageKey)).toBe(true);
    await files.purge(stored.storageKey);
    expect(await files.exists(stored.storageKey)).toBe(false);
  });

  it('uses unique storage keys for identically named files and rejects path traversal', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-files-'));
    temporaryDirectories.push(directory);
    const firstSource = join(directory, 'same.txt');
    const secondDirectory = join(directory, 'second');
    const secondSource = join(secondDirectory, 'same.txt');
    await (await import('node:fs/promises')).mkdir(secondDirectory);
    await writeFile(firstSource, 'one');
    await writeFile(secondSource, 'two');
    const files = new LocalFileStorageService(join(directory, 'vault'));

    const first = await files.saveFromPath(firstSource);
    const second = await files.saveFromPath(secondSource);
    expect(first.storageKey).not.toBe(second.storageKey);
    await expect(files.read('../workbench.db')).rejects.toThrow('存储键无效');
    await expect(files.saveFromPath('relative-path.txt')).rejects.toThrow('绝对路径');
  });

  it('journals and quarantines a copied file when the corresponding database commit fails', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-files-'));
    temporaryDirectories.push(directory);
    const sourcePath = join(directory, 'source.txt');
    await writeFile(sourcePath, 'payload');
    const gate = new WorkspaceMaintenanceGate();
    const databasePath = join(directory, 'data', 'workbench.db');
    const database = new DatabaseConnection(databasePath, undefined, undefined, gate);
    const files = new LocalFileStorageService(join(directory, 'vault'), undefined, gate);
    const journal = new StorageMutationJournal(join(directory, '.maintenance'));
    const coordinator = new WorkspaceMutationCoordinator(workspaceId, database, files, journal);
    await database.initialize();

    await expect(coordinator.createFile({ entityType: 'document', entityId, sourcePath }, () => {
      throw new Error('database write failed');
    })).rejects.toThrow('database write failed');
    expect(await journal.scan()).toHaveLength(1);
    await gate.withExclusive(() => coordinator.recoverPending(databasePath));
    const objects = await (await import('node:fs/promises')).readdir(join(directory, 'vault', 'objects'), { recursive: true });
    expect(objects.filter((entry) => entry.includes('-'))).toEqual([]);
    expect(await journal.scan()).toEqual([]);
    expect(await (await import('node:fs/promises')).readdir(join(directory, 'vault', '.recovery-orphans'))).toHaveLength(1);
    await database.close();
  });

  it('does not invoke the database commit when file copying fails', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-files-'));
    temporaryDirectories.push(directory);
    const gate = new WorkspaceMaintenanceGate();
    const database = new DatabaseConnection(join(directory, 'data', 'workbench.db'), undefined, undefined, gate);
    const files = new LocalFileStorageService(join(directory, 'vault'), undefined, gate);
    const journal = new StorageMutationJournal(join(directory, '.maintenance'));
    const coordinator = new WorkspaceMutationCoordinator(workspaceId, database, files, journal);
    await database.initialize();
    let committed = false;

    await expect(coordinator.createFile({ entityType: 'document', entityId, sourcePath: join(directory, 'missing.txt') }, () => {
      committed = true;
    })).rejects.toThrow();
    expect(committed).toBe(false);
    expect(await journal.scan()).toEqual([]);
    await database.close();
  });
});

const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';
const entityId = '89d5e9da-a0cc-4214-999f-15bb4aee6d53';
