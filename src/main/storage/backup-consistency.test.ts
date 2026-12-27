import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import archiver from 'archiver';
import * as unzipper from 'unzipper';
import { afterEach, describe, expect, it } from 'vitest';
import { CaseService } from '../cases/case-service';
import { AppConfigurationStore, getConfigurationPath } from '../config/app-configuration';
import { DatabaseConnection } from '../database/database-connection';
import { BackupService, type BackupFaultPoint, type BackupServiceOptions } from './backup-service';
import { LocalFileStorageService, type StoredFile } from './file-storage-service';
import { StorageMutationJournal } from './storage-mutation-journal';
import { WorkspaceIdentityStore } from './workspace-identity';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';
import { WorkspaceMutationCoordinator } from './workspace-mutation-coordinator';

const roots: string[] = [];
const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';
const caseInput = { caseName: '一致性备份案件', caseNumber: null, caseType: '民事', status: '审理中' as const, court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, primaryClientId: null };

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('BackupService consistent snapshot gate', () => {
  it.each(['BEFORE_PUBLISH', 'RESTORE_STAGED', 'RESTORE_SWAPPED'] as const)(
    'keeps the current database, attachments and settings after %s fails', async (point) => {
      const fixture = await createFixture();
      const { database, backups, root, files, stored, gate } = fixture;
      const backup = await backups.createBackup();
      const config = new AppConfigurationStore(getConfigurationPath(root), gate);
      await config.update(current => ({ ...current, theme: 'dark' }));
      await database.transaction(tx => tx.run("UPDATE cases SET case_name='恢复前'"));
      const failing = fixture.service({
        faultInjector: async (current, context) => {
          if (current !== point) return;
          if (point === 'RESTORE_STAGED') {
            await writeFile(join(context.temporaryPath!, 'config', 'settings.json'), '{}');
          } else {
            throw new Error('ENOSPC');
          }
        }
      });
      const expected = { BEFORE_PUBLISH: '自动备份失败', RESTORE_STAGED: '完整性校验失败', RESTORE_SWAPPED: '已回滚' };
      await expect(failing.restoreBackup(backup.backupPath, true)).rejects.toThrow(expected[point]);
      await database.close();
      await database.initialize();
      expect(await database.read(tx => tx.select('SELECT case_name FROM cases'))).toEqual([{ case_name: '恢复前' }]);
      expect((await config.load()).theme).toBe('dark');
      expect(await files.read(stored.storageKey)).toEqual(Buffer.from('snapshot-document'));
      expect(await readdir(root)).not.toContain('.restore-pending');
      await database.close();
    }
  );

  it('rejects a cancelled or changed selection and verifies the automatic backup on success', async () => {
    const { backups, database, root, gate } = await createFixture();
    const backup = await backups.createBackup();
    await expect(backups.restoreBackup(backup.backupPath, false)).rejects.toThrow('明确确认');
    await expect(backups.restoreBackup(backup.backupPath, true, { ...backup.manifest, createdAt: 'changed' })).rejects.toThrow('发生变化');
    const config = new AppConfigurationStore(getConfigurationPath(root), gate);
    await config.update(current => ({ ...current, theme: 'dark' }));
    const result = await backups.restoreBackup(backup.backupPath, true);
    expect((await config.load()).theme).toBe('system');
    expect(result.safetyBackupPath).not.toBe(backup.backupPath);
    await backups.verifyBackup(result.safetyBackupPath);
    await backups.restoreBackup(result.safetyBackupPath, true);
    expect((await config.load()).theme).toBe('dark');
    await database.close();
  });

  it('waits for an unfinished upload staging lifecycle', async () => {
    const fixture = await createFixture();
    let releaseUpload!: () => void;
    const barrier = new Promise<void>((resolve) => { releaseUpload = resolve; });
    let copied = false;
    const upload = fixture.gate.withShared(async () => {
      const staged = await fixture.files.stageFromPath(fixture.extraSourcePath, 'text/plain');
      copied = true;
      await barrier;
      await fixture.files.discardStaged(staged.stagingId);
    });
    await waitFor(() => copied);
    const backupPromise = fixture.backups.createBackup();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await formalBackups(fixture.root)).toEqual([]);

    releaseUpload();
    await upload;
    const backup = await backupPromise;
    expect(backup.manifest).toMatchObject({ backupFormatVersion: 2 });
    await fixture.database.close();
  });

  it('waits for delete and restore operations to reach a consistent database state', async () => {
    const fixture = await createFixture();
    let releaseDelete!: () => void;
    const deleteBarrier = new Promise<void>((resolve) => { releaseDelete = resolve; });
    let movedToTrash = false;
    const deleting = fixture.gate.withShared(async () => {
      await fixture.files.delete(fixture.stored.storageKey);
      movedToTrash = true;
      await deleteBarrier;
      await fixture.database.transaction((tx) => tx.run('UPDATE documents SET deleted_at=? WHERE id=?', [new Date().toISOString(), fixture.documentId]));
    });
    await waitFor(() => movedToTrash);
    const deletedBackupPromise = fixture.backups.createBackup();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await formalBackups(fixture.root)).toEqual([]);
    releaseDelete();
    await deleting;
    await deletedBackupPromise;

    let releaseRestore!: () => void;
    const restoreBarrier = new Promise<void>((resolve) => { releaseRestore = resolve; });
    let movedToActive = false;
    const restoring = fixture.gate.withShared(async () => {
      await fixture.files.restore(fixture.stored.storageKey);
      movedToActive = true;
      await restoreBarrier;
      await fixture.database.transaction((tx) => tx.run('UPDATE documents SET deleted_at=NULL WHERE id=?', [fixture.documentId]));
    });
    await waitFor(() => movedToActive);
    const restoredBackupPromise = fixture.backups.createBackup();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await formalBackups(fixture.root)).length).toBe(1);
    releaseRestore();
    await restoring;
    await restoredBackupPromise;
    expect((await formalBackups(fixture.root)).length).toBe(2);
    await fixture.database.close();
  });
});

describe('BackupService immutable snapshot and integrity', () => {
  it('fails the entire snapshot when a live source changes during copying', async () => {
    const fixture = await createFixture();
    let changed = false;
    const backups = fixture.service({
      afterSnapshotFileCopied: async (source) => {
        if (!changed && source === fixture.files.getFilePath(fixture.stored.storageKey)) {
          changed = true;
          await writeFile(source, 'changed-during-copy');
        }
      }
    });

    await expect(backups.createBackup()).rejects.toThrow('快照期间源文件发生变化');
    expect(await formalBackups(fixture.root)).toEqual([]);
    await fixture.database.close();
  });

  it('archives the immutable snapshot even if the live file changes after the gate is released', async () => {
    const fixture = await createFixture();
    const original = await readFile(fixture.files.getFilePath(fixture.stored.storageKey));
    const backups = fixture.service({
      faultInjector: async (point) => {
        if (point === 'SNAPSHOT_READY') {
          await writeFile(fixture.files.getFilePath(fixture.stored.storageKey), 'changed-after-snapshot');
        }
      }
    });

    const backup = await backups.createBackup();
    expect(await readArchiveEntry(backup.backupPath, `files/${fixture.stored.storageKey}`)).toEqual(original);
    await fixture.database.close();
  });

  it.each(['delete', 'change'] as const)('rejects a snapshot file that is %s after snapshot validation', async (action) => {
    const fixture = await createFixture();
    const backups = fixture.service({
      faultInjector: async (point, context) => {
        if (point === 'SNAPSHOT_READY' && context.snapshot) {
          const path = join(context.snapshot.root, 'files', ...fixture.stored.storageKey.split('/'));
          if (action === 'delete') await rm(path); else await writeFile(path, 'tampered-snapshot');
        }
      }
    });

    await expect(backups.createBackup()).rejects.toThrow('未发布正式备份');
    expect(await formalBackups(fixture.root)).toEqual([]);
    await fixture.database.close();
  });

  it.each(['active', 'trash'] as const)('rejects an orphaned %s file', async (location) => {
    const fixture = await createFixture();
    const orphan = await fixture.files.saveFromPath(fixture.extraSourcePath, 'text/plain');
    if (location === 'trash') await fixture.files.delete(orphan.storageKey);

    await expect(fixture.backups.createBackup()).rejects.toThrow();
    expect(await formalBackups(fixture.root)).toEqual([]);
    await fixture.database.close();
  });

  it('rejects a database attachment reference whose file is missing', async () => {
    const fixture = await createFixture();
    await fixture.files.purge(fixture.stored.storageKey);

    await expect(fixture.backups.createBackup()).rejects.toThrow();
    expect(await formalBackups(fixture.root)).toEqual([]);
    await fixture.database.close();
  });
});

describe('BackupService archive publication', () => {
  it('cleans an interrupted or ENOSPC temporary archive without publishing a formal name', async () => {
    const fixture = await createFixture();
    const failure = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    const backups = fixture.service({ faultInjector: failAt('BEFORE_ARCHIVE_FINALIZE', failure) });

    await expect(backups.createBackup()).rejects.toThrow('未发布正式备份');
    expect(await formalBackups(fixture.root)).toEqual([]);
    expect((await readdir(join(fixture.root, 'backups'))).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    await fixture.database.close();
  });

  it('rejects an archive damaged before verification and preserves an earlier formal backup', async () => {
    const fixture = await createFixture();
    const first = await fixture.backups.createBackup();
    const firstContents = await readFile(first.backupPath);
    const failing = fixture.service({
      faultInjector: async (point, context) => {
        if (point === 'ARCHIVE_WRITTEN' && context.temporaryPath) {
          await writeFile(context.temporaryPath, 'damaged zip');
        }
      }
    });

    await expect(failing.createBackup()).rejects.toThrow('未发布正式备份');
    expect(await readFile(first.backupPath)).toEqual(firstContents);
    expect(await formalBackups(fixture.root)).toEqual([first.backupPath]);
    await fixture.database.close();
  });

  it('does not overwrite an existing backup when the generated final name is repeated', async () => {
    const fixture = await createFixture();
    const options = { idFactory: () => 'b71c356f-f308-4f37-85dc-2930c69319e7', now: () => new Date('2026-11-01T00:00:00.000Z') };
    const backups = fixture.service(options);
    const first = await backups.createBackup();
    const firstContents = await readFile(first.backupPath);

    await expect(backups.createBackup()).rejects.toThrow('未发布正式备份');
    expect(await readFile(first.backupPath)).toEqual(firstContents);
    expect(await formalBackups(fixture.root)).toEqual([first.backupPath]);
    await fixture.database.close();
  });

  it('continues to verify a legacy v1 backup without rewriting it', async () => {
    const fixture = await createFixture();
    const databaseContents = await fixture.database.createSnapshot();
    const path = join(fixture.root, 'backups', 'legacy.plwbackup');
    await mkdirForFile(path);
    await writeLegacyArchive(path, databaseContents);
    const before = await readFile(path);

    const verified = await fixture.backups.verifyBackup(path);
    expect(verified.manifest).toMatchObject({ formatVersion: 1, databaseSchemaVersion: 8 });
    expect(await readFile(path)).toEqual(before);
    await fixture.database.close();
  });
});

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'plw-consistent-backup-'));
  roots.push(root);
  const gate = new WorkspaceMaintenanceGate();
  const database = new DatabaseConnection(join(root, 'data', 'workbench.db'), undefined, undefined, gate);
  const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
  const journal = new StorageMutationJournal(join(root, '.maintenance'));
  await database.initialize();
  await new WorkspaceIdentityStore().createMarker({ dataRoot: root, environment: 'test', schemaVersion: 11, workspaceId });
  await new AppConfigurationStore(getConfigurationPath(root), gate).load();
  const caseRecord = await new CaseService(database).create(caseInput);
  const sourcePath = join(root, 'document.txt');
  const extraSourcePath = join(root, 'extra.txt');
  await writeFile(sourcePath, 'snapshot-document');
  await writeFile(extraSourcePath, 'extra-file');
  const documentId = randomUUID();
  let stored: StoredFile | undefined;
  const mutations = new WorkspaceMutationCoordinator(workspaceId, database, files, journal);
  await mutations.createFile({ entityType: 'document', entityId: documentId, sourcePath, mimeType: 'text/plain' }, (tx, file) => {
    stored = file;
    const now = new Date().toISOString();
    tx.run('INSERT INTO documents (id,case_id,title,document_type,status,storage_key,original_file_name,mime_type,file_size,sha256,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [documentId, caseRecord.id, '一致性文书', '其他', '草稿', file.storageKey, file.originalName, file.mimeType, file.size, file.sha256, now, now]);
  });
  if (!stored) throw new Error('stored file missing');
  const service = (options: BackupServiceOptions = {}) => new BackupService(root, database, undefined, gate, { files, ...options });
  return { root, gate, database, files, stored, documentId, extraSourcePath, backups: service(), service };
}

function failAt(point: BackupFaultPoint, error: Error) {
  return (current: BackupFaultPoint) => { if (current === point) throw error; };
}

async function formalBackups(root: string): Promise<string[]> {
  const directory = join(root, 'backups');
  try {
    return (await readdir(directory))
      .filter((name) => name.endsWith('.plwbackup'))
      .map((name) => join(directory, name))
      .sort();
  } catch {
    return [];
  }
}

async function readArchiveEntry(path: string, entryPath: string): Promise<Buffer> {
  const archive = await unzipper.Open.file(path);
  const entry = archive.files.find((item) => item.path === entryPath);
  if (!entry) throw new Error(`missing archive entry ${entryPath}`);
  const chunks: Buffer[] = [];
  for await (const chunk of entry.stream()) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function writeLegacyArchive(path: string, databaseContents: Buffer): Promise<void> {
  const manifest = {
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    databaseSchemaVersion: 8,
    entries: [{ path: 'database/workbench.db', size: databaseContents.length, sha256: createHash('sha256').update(databaseContents).digest('hex') }]
  };
  const archive = archiver('zip');
  const output = createWriteStream(path, { flags: 'wx' });
  const finished = new Promise<void>((resolve, reject) => {
    output.on('close', resolve); output.on('error', reject); archive.on('error', reject);
  });
  archive.pipe(output);
  archive.append(databaseContents, { name: 'database/workbench.db' });
  archive.append(JSON.stringify(manifest), { name: 'manifest.json' });
  await archive.finalize();
  await finished;
}

async function mkdirForFile(path: string): Promise<void> {
  await import('node:fs/promises').then(({ mkdir }) => mkdir(dirname(path), { recursive: true }));
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('condition not reached');
}
