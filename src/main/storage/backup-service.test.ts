import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APPLICATION_VERSION } from '../../shared/application-identity';
import { DatabaseConnection } from '../database/database-connection';
import { LocalFileStorageService } from './file-storage-service';
import { BackupService } from './backup-service';
import { WorkspaceIdentityStore } from './workspace-identity';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('BackupService', () => {
  it('creates a verifiable backup and restores database and files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-backup-'));
    temporaryDirectories.push(root);
    const gate = new WorkspaceMaintenanceGate();
    const database = new DatabaseConnection(join(root, 'data', 'workbench.db'), undefined, undefined, gate);
    await database.initialize();
    await new WorkspaceIdentityStore().createMarker({ dataRoot: root, environment: 'test', schemaVersion: 11 });
    await database.transaction((transaction) => {
      transaction.run('CREATE TABLE restore_test (value TEXT NOT NULL)');
      transaction.run('INSERT INTO restore_test (value) VALUES (?)', ['before-backup']);
      transaction.run("INSERT INTO cases (id,case_name,case_type,status,created_at,updated_at) VALUES ('11111111-1111-4111-8111-111111111111','备份案件','民事','审理中',?,?)", [new Date().toISOString(), new Date().toISOString()]);
    });
    const sourcePath = join(root, 'source.txt');
    await writeFile(sourcePath, 'file before backup');
    const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
    const stored = await files.saveFromPath(sourcePath, 'text/plain');
    await database.transaction((transaction) => transaction.run("INSERT INTO documents (id,case_id,title,document_type,status,storage_key,original_file_name,mime_type,file_size,sha256,created_at,updated_at) VALUES ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','备份文书','其他','草稿',?,?,?,?,?,?,?)", [stored.storageKey, stored.originalName, stored.mimeType, stored.size, stored.sha256, stored.createdAt, stored.createdAt]));
    const backups = new BackupService(root, database, undefined, gate, { files });

    const backup = await backups.createBackup();
    expect(backup.manifest).toMatchObject({ backupFormatVersion: 2, workspaceLayoutVersion: 1, schemaVersion: 11, workspaceId: expect.any(String), backupId: expect.any(String), applicationVersion: APPLICATION_VERSION });
    expect((await backups.verifyBackup(backup.backupPath)).manifest.entries).toHaveLength(2);
    await database.transaction((transaction) => transaction.run('INSERT INTO restore_test (value) VALUES (?)', ['after-backup']));
    await files.delete(stored.storageKey);
    await database.transaction((transaction) => transaction.run("UPDATE documents SET deleted_at=? WHERE id='22222222-2222-4222-8222-222222222222'", [new Date().toISOString()]));

    const restored = await backups.restoreBackup(backup.backupPath, true);
    expect(restored.restartRequired).toBe(true);
    expect(await database.read((transaction) => transaction.select<{ value: string }>('SELECT value FROM restore_test'))).toEqual([{ value: 'before-backup' }]);
    expect(await files.read(stored.storageKey)).toEqual(Buffer.from('file before backup'));
    await database.close();
  });

  it('rejects a damaged backup before changing current data', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-backup-'));
    temporaryDirectories.push(root);
    const gate = new WorkspaceMaintenanceGate();
    const database = new DatabaseConnection(join(root, 'data', 'workbench.db'), undefined, undefined, gate);
    await database.initialize();
    await new WorkspaceIdentityStore().createMarker({ dataRoot: root, environment: 'test', schemaVersion: 11 });
    await database.transaction((transaction) => {
      transaction.run('CREATE TABLE protected_value (value TEXT NOT NULL)');
      transaction.run('INSERT INTO protected_value (value) VALUES (?)', ['keep-me']);
    });
    const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
    const backups = new BackupService(root, database, undefined, gate, { files });
    const damagedBackup = join(root, 'damaged.plwbackup');
    await writeFile(damagedBackup, 'not a zip archive');

    await expect(backups.restoreBackup(damagedBackup, true)).rejects.toThrow('备份');
    expect(await database.read((transaction) => transaction.select<{ value: string }>('SELECT value FROM protected_value'))).toEqual([{ value: 'keep-me' }]);
    await database.close();
  });
});
