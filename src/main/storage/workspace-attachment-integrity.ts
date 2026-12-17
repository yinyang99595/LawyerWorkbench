import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import initSqlJs from 'sql.js';
import type { FileStorageService } from './file-storage-service';
import type { BackupEntry } from './backup-format';

export interface AttachmentDatabaseRecord {
  entityType: 'document' | 'evidence-file';
  entityId: string;
  storageKey: string;
  size: number;
  sha256: string;
  deleted: boolean;
}

export class WorkspaceAttachmentIntegrityError extends Error {}

export class WorkspaceAttachmentIntegrityService {
  public constructor(private readonly files: FileStorageService) {}

  public async verify(databasePath: string): Promise<void> {
    const records = await readAttachmentRecords(databasePath);
    const expectedActive = new Set<string>();
    const expectedTrash = new Set<string>();
    for (const record of records) {
      const locations = await this.files.inspectLocations(record.storageKey);
      if (locations.active === locations.trash || locations.staging) {
        throw new WorkspaceAttachmentIntegrityError(`附件位置异常：${record.entityType}/${record.entityId}`);
      }
      const expectedLocation = record.deleted ? 'trash' : 'active';
      if (!locations[expectedLocation]) {
        throw new WorkspaceAttachmentIntegrityError(`附件位置与数据库状态不一致：${record.entityType}/${record.entityId}`);
      }
      const metadata = await this.files.getMetadataAt(record.storageKey, expectedLocation);
      if (metadata.size !== record.size || metadata.sha256 !== record.sha256) {
        throw new WorkspaceAttachmentIntegrityError(`附件大小或哈希与数据库不一致：${record.entityType}/${record.entityId}`);
      }
      if (record.deleted) {
        expectedTrash.add(`.trash/${createHash('sha256').update(record.storageKey).digest('hex')}`);
      } else {
        expectedActive.add(record.storageKey);
      }
    }

    const actual = await this.files.listStoredRelativePaths();
    const orphanedActive = actual.active.filter((path) => !expectedActive.has(path));
    const orphanedTrash = actual.trash.filter((path) => !expectedTrash.has(path));
    if (orphanedActive.length > 0 || orphanedTrash.length > 0) {
      throw new WorkspaceAttachmentIntegrityError('文件对象库存在数据库未引用的孤立文件。');
    }
  }
}

export async function readAttachmentRecords(databasePath: string): Promise<AttachmentDatabaseRecord[]> {
  let contents: Buffer;
  try {
    contents = await readFile(databasePath);
  } catch (error) {
    if (isMissingFile(error)) {
      return [];
    }
    throw error;
  }
  return readAttachmentRecordsFromContents(contents);
}

export async function readAttachmentRecordsFromContents(contents: Uint8Array): Promise<AttachmentDatabaseRecord[]> {
  const SQLite = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
  const database = new SQLite.Database(contents);
  try {
    const tableNames = new Set(
      (database.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('documents','evidence_files')")[0]?.values ?? [])
        .map(([name]) => String(name))
    );
    const queries: string[] = [];
    if (tableNames.has('documents')) {
      queries.push("SELECT 'document' AS entity_type, id AS entity_id, storage_key, file_size, sha256, deleted_at FROM documents");
    }
    if (tableNames.has('evidence_files')) {
      queries.push("SELECT 'evidence-file' AS entity_type, id AS entity_id, storage_key, file_size, sha256, deleted_at FROM evidence_files");
    }
    if (queries.length === 0) {
      return [];
    }
    const rows = database.exec(queries.join(' UNION ALL '))[0]?.values ?? [];
    return rows.map(([entityType, entityId, storageKey, size, sha256, deletedAt]) => ({
      entityType: entityType === 'document' ? 'document' : 'evidence-file',
      entityId: String(entityId),
      storageKey: String(storageKey),
      size: Number(size),
      sha256: String(sha256),
      deleted: deletedAt !== null
    }));
  } finally {
    database.close();
  }
}

export function verifyAttachmentBackupEntries(records: AttachmentDatabaseRecord[], entries: BackupEntry[]): void {
  const entryMap = new Map(entries.map((entry) => [entry.path, entry]));
  const expectedPaths = new Set<string>();
  for (const record of records) {
    const path = record.deleted
      ? `files/.trash/${createHash('sha256').update(record.storageKey).digest('hex')}`
      : `files/${record.storageKey}`;
    expectedPaths.add(path);
    const entry = entryMap.get(path);
    if (!entry) {
      throw new WorkspaceAttachmentIntegrityError(`备份缺少附件：${record.entityType}/${record.entityId}`);
    }
    if (entry.size !== record.size || entry.sha256 !== record.sha256) {
      throw new WorkspaceAttachmentIntegrityError(`备份附件元数据不一致：${record.entityType}/${record.entityId}`);
    }
  }
  const unexplained = entries
    .filter((entry) => entry.path.startsWith('files/'))
    .find((entry) => !expectedPaths.has(entry.path));
  if (unexplained) {
    throw new WorkspaceAttachmentIntegrityError(`备份包含数据库未引用的文件：${unexplained.path}`);
  }
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
