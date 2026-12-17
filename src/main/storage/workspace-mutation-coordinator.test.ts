import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaseService } from '../cases/case-service';
import { DatabaseConnection } from '../database/database-connection';
import type { StoredFile } from './file-storage-service';
import { LocalFileStorageService } from './file-storage-service';
import { StorageMutationJournal, type StorageMutationState } from './storage-mutation-journal';
import { WorkspaceAttachmentIntegrityError } from './workspace-attachment-integrity';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';
import { WorkspaceMutationCoordinator, type MutationCheckpoint } from './workspace-mutation-coordinator';

const roots: string[] = [];
const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';
const caseInput = { caseName: '崩溃恢复案件', caseNumber: null, caseType: '民事', status: '审理中' as const, court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, primaryClientId: null };

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('WorkspaceMutationCoordinator create recovery', () => {
  it.each([
    'COPY_PENDING',
    'AFTER_FILE_COPY',
    'STAGED',
    'ACTIVE_RENAME_PENDING',
    'FILE_ACTIVE',
    'DB_COMMIT_PENDING',
    'DB_COMMITTED',
    'COMPLETED',
    'AFTER_COMPLETED_BEFORE_REMOVE'
  ] satisfies MutationCheckpoint[])('recovers a create interrupted at %s', async (checkpoint) => {
    const fixture = await createFixture();
    const entityId = randomUUID();
    const crashing = fixture.coordinatorWithFault(checkpoint);

    await expect(createDocument(fixture, crashing, entityId)).rejects.toThrow('injected crash');
    await fixture.recover();

    const row = await fixture.database.read((tx) => tx.select<{ storage_key: string }>('SELECT storage_key FROM documents WHERE id=?', [entityId])[0]);
    const committed = checkpoint === 'DB_COMMITTED' || checkpoint === 'COMPLETED' || checkpoint === 'AFTER_COMPLETED_BEFORE_REMOVE';
    expect(Boolean(row)).toBe(committed);
    if (row) {
      expect((await fixture.files.inspectLocations(row.storage_key)).active).toBe(true);
    }
    expect(await fixture.journal.scan()).toEqual([]);
    await fixture.database.close();
  });
});

describe('WorkspaceMutationCoordinator delete and restore recovery', () => {
  it.each([
    'FILE_ACTIVE',
    'TRASH_RENAME_PENDING',
    'FILE_IN_TRASH',
    'DB_COMMIT_PENDING',
    'DB_COMMITTED',
    'COMPLETED',
    'AFTER_COMPLETED_BEFORE_REMOVE'
  ] satisfies MutationCheckpoint[])('recovers a delete interrupted at %s', async (checkpoint) => {
    const fixture = await createFixture();
    const entityId = randomUUID();
    const stored = await createDocument(fixture, fixture.coordinator, entityId);
    const crashing = fixture.coordinatorWithFault(checkpoint);

    await expect(crashing.deleteFile(entity(stored, entityId), (tx) => tx.run('UPDATE documents SET deleted_at=? WHERE id=?', [new Date().toISOString(), entityId])))
      .rejects.toThrow('injected crash');
    await fixture.recover();

    const deletedAt = await fixture.database.read((tx) => tx.select<{ deleted_at: string | null }>('SELECT deleted_at FROM documents WHERE id=?', [entityId])[0]?.deleted_at);
    const committed = checkpoint === 'DB_COMMITTED' || checkpoint === 'COMPLETED' || checkpoint === 'AFTER_COMPLETED_BEFORE_REMOVE';
    expect(Boolean(deletedAt)).toBe(committed);
    const locations = await fixture.files.inspectLocations(stored.storageKey);
    expect(locations.trash).toBe(committed);
    expect(locations.active).toBe(!committed);
    await fixture.database.close();
  });

  it.each([
    'FILE_IN_TRASH',
    'ACTIVE_RENAME_PENDING',
    'FILE_ACTIVE',
    'DB_COMMIT_PENDING',
    'DB_COMMITTED',
    'COMPLETED',
    'AFTER_COMPLETED_BEFORE_REMOVE'
  ] satisfies MutationCheckpoint[])('recovers a restore interrupted at %s', async (checkpoint) => {
    const fixture = await createFixture();
    const entityId = randomUUID();
    const stored = await createDocument(fixture, fixture.coordinator, entityId);
    await fixture.coordinator.deleteFile(entity(stored, entityId), (tx) => tx.run('UPDATE documents SET deleted_at=? WHERE id=?', [new Date().toISOString(), entityId]));
    const crashing = fixture.coordinatorWithFault(checkpoint);

    await expect(crashing.restoreFile(entity(stored, entityId), (tx) => tx.run('UPDATE documents SET deleted_at=NULL WHERE id=?', [entityId])))
      .rejects.toThrow('injected crash');
    await fixture.recover();

    const deletedAt = await fixture.database.read((tx) => tx.select<{ deleted_at: string | null }>('SELECT deleted_at FROM documents WHERE id=?', [entityId])[0]?.deleted_at);
    const committed = checkpoint === 'DB_COMMITTED' || checkpoint === 'COMPLETED' || checkpoint === 'AFTER_COMPLETED_BEFORE_REMOVE';
    expect(deletedAt === null).toBe(committed);
    const locations = await fixture.files.inspectLocations(stored.storageKey);
    expect(locations.active).toBe(committed);
    expect(locations.trash).toBe(!committed);
    await fixture.database.close();
  });
});

describe('WorkspaceMutationCoordinator ambiguous state protection', () => {
  it('blocks when active and trash both exist', async () => {
    const fixture = await createFixture();
    const entityId = randomUUID();
    const stored = await createDocument(fixture, fixture.coordinator, entityId);
    const metadata = await fixture.files.getMetadata(stored.storageKey);
    await fixture.files.delete(stored.storageKey);
    const trashPath = join(fixture.root, 'files', '.trash', createHash('sha256').update(stored.storageKey).digest('hex'));
    const activePath = fixture.files.getFilePath(stored.storageKey);
    await mkdir(dirname(activePath), { recursive: true });
    await copyFile(trashPath, activePath);
    await fixture.journal.create(journalInput(entityId, stored, metadata, 'delete-file', 'FILE_ACTIVE'));

    await expect(fixture.recover()).rejects.toThrow('多个文件副本');
    await fixture.database.close();
  });

  it('blocks when neither active nor trash exists', async () => {
    const fixture = await createFixture();
    const entityId = randomUUID();
    const stored = await createDocument(fixture, fixture.coordinator, entityId);
    const metadata = await fixture.files.getMetadata(stored.storageKey);
    await fixture.files.purge(stored.storageKey);
    await fixture.journal.create(journalInput(entityId, stored, metadata, 'delete-file', 'FILE_ACTIVE'));

    await expect(fixture.recover()).rejects.toThrow('文件不存在');
    await fixture.database.close();
  });

  it('blocks when file hash differs from the journal and database', async () => {
    const fixture = await createFixture();
    const entityId = randomUUID();
    const stored = await createDocument(fixture, fixture.coordinator, entityId);
    const metadata = await fixture.files.getMetadata(stored.storageKey);
    await writeFile(fixture.files.getFilePath(stored.storageKey), 'tampered');
    await fixture.journal.create(journalInput(entityId, stored, metadata, 'delete-file', 'FILE_ACTIVE'));

    await expect(fixture.recover()).rejects.toThrow('大小或哈希不匹配');
    await fixture.database.close();
  });

  it('detects orphaned objects and missing database attachments', async () => {
    const orphanFixture = await createFixture();
    await orphanFixture.files.saveFromPath(orphanFixture.sourcePath, 'text/plain');
    await expect(orphanFixture.recover()).rejects.toBeInstanceOf(WorkspaceAttachmentIntegrityError);
    await orphanFixture.database.close();

    const missingFixture = await createFixture();
    const entityId = randomUUID();
    const stored = await createDocument(missingFixture, missingFixture.coordinator, entityId);
    await missingFixture.files.purge(stored.storageKey);
    await expect(missingFixture.recover()).rejects.toBeInstanceOf(WorkspaceAttachmentIntegrityError);
    await missingFixture.database.close();
  });

  it('blocks a journal from another workspace', async () => {
    const fixture = await createFixture();
    const entityId = randomUUID();
    const stored = await createDocument(fixture, fixture.coordinator, entityId);
    const metadata = await fixture.files.getMetadata(stored.storageKey);
    await fixture.journal.create({ ...journalInput(entityId, stored, metadata, 'delete-file', 'FILE_ACTIVE'), workspaceId: '764f8f22-998b-459c-ae7f-c99e79bfd4bb' });

    await expect(fixture.recover()).rejects.toThrow('其他 workspace');
    await fixture.database.close();
  });
});

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'plw-mutation-'));
  roots.push(root);
  const gate = new WorkspaceMaintenanceGate();
  const databasePath = join(root, 'data', 'workbench.db');
  const database = new DatabaseConnection(databasePath, undefined, undefined, gate);
  const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
  const journal = new StorageMutationJournal(join(root, '.maintenance'));
  await database.initialize();
  const caseRecord = await new CaseService(database).create(caseInput);
  const sourcePath = join(root, 'source.txt');
  await writeFile(sourcePath, 'mutation-content');
  const coordinator = new WorkspaceMutationCoordinator(workspaceId, database, files, journal);
  return {
    root,
    gate,
    database,
    databasePath,
    files,
    journal,
    caseId: caseRecord.id,
    sourcePath,
    coordinator,
    coordinatorWithFault: (checkpoint: MutationCheckpoint) => new WorkspaceMutationCoordinator(
      workspaceId,
      database,
      files,
      journal,
      (current) => { if (current === checkpoint) throw new Error('injected crash'); }
    ),
    recover: () => gate.withExclusive(() => coordinator.recoverPending(databasePath))
  };
}

async function createDocument(
  fixture: Awaited<ReturnType<typeof createFixture>>,
  coordinator: WorkspaceMutationCoordinator,
  entityId: string
): Promise<StoredFile> {
  let stored: StoredFile | undefined;
  await coordinator.createFile(
    { entityType: 'document', entityId, sourcePath: fixture.sourcePath, mimeType: 'text/plain' },
    (tx, file) => {
      stored = file;
      const now = new Date().toISOString();
      tx.run('INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)', [entityId, fixture.caseId, '测试文书', '其他', '草稿', file.storageKey, file.originalName, file.mimeType, file.size, file.sha256, now, now]);
    }
  );
  if (!stored) {
    throw new Error('stored file missing');
  }
  return stored;
}

function entity(stored: StoredFile, entityId: string) {
  return { entityType: 'document' as const, entityId, storageKey: stored.storageKey };
}

function journalInput(
  entityId: string,
  stored: StoredFile,
  metadata: { size: number; sha256: string },
  operationType: 'delete-file' | 'restore-file',
  state: StorageMutationState
) {
  return {
    operationId: randomUUID(),
    workspaceId,
    operationType,
    entityType: 'document' as const,
    entityId,
    storageKey: stored.storageKey,
    stagingId: null,
    expectedSize: metadata.size,
    expectedSha256: metadata.sha256,
    state
  };
}
