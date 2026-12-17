import { randomUUID } from 'node:crypto';
import { writeFile, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CaseService } from '../main/cases/case-service';
import { DatabaseConnection } from '../main/database/database-connection';
import { LocalFileStorageService, type StoredFile } from '../main/storage/file-storage-service';
import { StorageMutationJournal } from '../main/storage/storage-mutation-journal';
import { WorkspaceMaintenanceGate } from '../main/storage/workspace-maintenance-gate';
import { WorkspaceMutationCoordinator, type MutationCheckpoint } from '../main/storage/workspace-mutation-coordinator';

const root = requiredEnvironment('PLW_CRASH_ROOT');
const checkpoint = requiredEnvironment('PLW_CRASH_CHECKPOINT') as MutationCheckpoint;
const mode = requiredEnvironment('PLW_CRASH_MODE') as 'create' | 'delete' | 'restore';
const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';
const databasePath = join(root, 'data', 'workbench.db');
const gate = new WorkspaceMaintenanceGate();
const database = new DatabaseConnection(databasePath, undefined, undefined, gate);
const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
const journal = new StorageMutationJournal(join(root, '.maintenance'));

await mkdir(root, { recursive: true });
await database.initialize();
const caseRecord = await new CaseService(database).create({
  caseName: '独立进程故障案件', caseNumber: null, caseType: '民事', status: '审理中', court: null, judge: null,
  filingDate: null, hearingDate: null, amount: null, description: null, notes: null, primaryClientId: null
});
const sourcePath = join(root, 'source.txt');
await new Promise<void>((resolveWrite, rejectWrite) => writeFile(sourcePath, 'process-crash-content', (error) => error ? rejectWrite(error) : resolveWrite()));
const entityId = randomUUID();
const stable = new WorkspaceMutationCoordinator(workspaceId, database, files, journal);
let stored: StoredFile | undefined;

if (mode !== 'create') {
  stored = await createDocument(stable);
  if (mode === 'restore') {
    await stable.deleteFile(entity(stored), (tx) => tx.run('UPDATE documents SET deleted_at=? WHERE id=?', [new Date().toISOString(), entityId]));
  }
}

writeFileSync(join(root, 'fixture-meta.json'), JSON.stringify({ entityId, storageKey: stored?.storageKey ?? null }));
const crashing = new WorkspaceMutationCoordinator(workspaceId, database, files, journal, (current) => {
  if (current === checkpoint) {
    writeFileSync(join(root, 'checkpoint-reached.txt'), String(current));
    process.kill(process.pid, 'SIGKILL');
  }
});

if (mode === 'create') {
  await createDocument(crashing);
} else if (mode === 'delete' && stored) {
  await crashing.deleteFile(entity(stored), (tx) => tx.run('UPDATE documents SET deleted_at=? WHERE id=?', [new Date().toISOString(), entityId]));
} else if (mode === 'restore' && stored) {
  await crashing.restoreFile(entity(stored), (tx) => tx.run('UPDATE documents SET deleted_at=NULL WHERE id=?', [entityId]));
}

throw new Error(`checkpoint was not reached: ${checkpoint}`);

async function createDocument(coordinator: WorkspaceMutationCoordinator): Promise<StoredFile> {
  let result: StoredFile | undefined;
  await coordinator.createFile({ entityType: 'document', entityId, sourcePath, mimeType: 'text/plain' }, (tx, file) => {
    result = file;
    const now = new Date().toISOString();
    tx.run('INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)', [entityId, caseRecord.id, '进程故障文书', '其他', '草稿', file.storageKey, file.originalName, file.mimeType, file.size, file.sha256, now, now]);
  });
  if (!result) {
    throw new Error('document storage result missing');
  }
  return result;
}

function entity(file: StoredFile) {
  return { entityType: 'document' as const, entityId, storageKey: file.storageKey };
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}
