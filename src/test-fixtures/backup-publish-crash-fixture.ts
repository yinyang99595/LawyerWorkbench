import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CaseService } from '../main/cases/case-service';
import { AppConfigurationStore, getConfigurationPath } from '../main/config/app-configuration';
import { DatabaseConnection } from '../main/database/database-connection';
import { BackupService, type BackupFaultPoint } from '../main/storage/backup-service';
import { LocalFileStorageService } from '../main/storage/file-storage-service';
import { StorageMutationJournal } from '../main/storage/storage-mutation-journal';
import { WorkspaceIdentityStore } from '../main/storage/workspace-identity';
import { WorkspaceMaintenanceGate } from '../main/storage/workspace-maintenance-gate';
import { WorkspaceMutationCoordinator } from '../main/storage/workspace-mutation-coordinator';

const root = requiredEnvironment('PLW_BACKUP_CRASH_ROOT');
const checkpoint = requiredEnvironment('PLW_BACKUP_CRASH_CHECKPOINT') as BackupFaultPoint;
const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';
await mkdir(root, { recursive: true });
const gate = new WorkspaceMaintenanceGate();
const database = new DatabaseConnection(join(root, 'data', 'workbench.db'), undefined, undefined, gate);
const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
await database.initialize();
await new WorkspaceIdentityStore().createMarker({ dataRoot: root, environment: 'test', schemaVersion: 11, workspaceId });
await new AppConfigurationStore(getConfigurationPath(root), gate).load();
const caseRecord = await new CaseService(database).create({
  caseName: '备份发布故障案件', caseNumber: null, caseType: '民事', status: '审理中', court: null, judge: null,
  filingDate: null, hearingDate: null, amount: null, description: null, notes: null, primaryClientId: null
});
const source = join(root, 'document.txt');
await writeFile(source, 'backup-publish-crash');
const documentId = randomUUID();
const mutations = new WorkspaceMutationCoordinator(
  workspaceId,
  database,
  files,
  new StorageMutationJournal(join(root, '.maintenance'))
);
await mutations.createFile({ entityType: 'document', entityId: documentId, sourcePath: source, mimeType: 'text/plain' }, (tx, file) => {
  const now = new Date().toISOString();
  tx.run('INSERT INTO documents (id,case_id,title,document_type,status,storage_key,original_file_name,mime_type,file_size,sha256,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [documentId, caseRecord.id, '发布故障文书', '其他', '草稿', file.storageKey, file.originalName, file.mimeType, file.size, file.sha256, now, now]);
});

const backups = new BackupService(root, database, undefined, gate, {
  files,
  faultInjector: (point) => {
    if (point === checkpoint) {
      writeFileSync(join(root, 'checkpoint-reached.txt'), point);
      process.kill(process.pid, 'SIGKILL');
    }
  }
});
await backups.createBackup();
throw new Error(`checkpoint was not reached: ${checkpoint}`);

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}
