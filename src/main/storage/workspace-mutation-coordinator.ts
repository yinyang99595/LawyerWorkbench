import { randomUUID } from 'node:crypto';
import type { DatabaseService, DatabaseTransaction } from '../database/database-connection';
import type { FileStorageService, StoredFile, StoredFileLocation } from './file-storage-service';
import {
  StorageMutationJournal,
  type StorageMutationEntityType,
  type StorageMutationRecord,
  type StorageMutationState
} from './storage-mutation-journal';
import { WorkspaceAttachmentIntegrityService, readAttachmentRecords, type AttachmentDatabaseRecord } from './workspace-attachment-integrity';
import type { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

export type MutationCheckpoint =
  | 'AFTER_FILE_COPY'
  | StorageMutationState
  | 'AFTER_COMPLETED_BEFORE_REMOVE';

export type MutationFaultInjector = (checkpoint: MutationCheckpoint, record: StorageMutationRecord | null) => Promise<void> | void;

export interface MutationEntityInput {
  entityType: StorageMutationEntityType;
  entityId: string;
  storageKey: string;
}

export class WorkspaceMutationRecoveryError extends Error {}

export class WorkspaceMutationCoordinator {
  private readonly gate: WorkspaceMaintenanceGate;
  private readonly integrity: WorkspaceAttachmentIntegrityService;

  public constructor(
    private readonly workspaceId: string,
    private readonly database: DatabaseService,
    private readonly files: FileStorageService,
    private readonly journal: StorageMutationJournal,
    private readonly faultInjector?: MutationFaultInjector
  ) {
    this.gate = database.getMaintenanceGate();
    if (files.getMaintenanceGate() !== this.gate) {
      throw new Error('数据库与文件库必须共享同一个 WorkspaceMaintenanceGate。');
    }
    this.integrity = new WorkspaceAttachmentIntegrityService(files);
  }

  public createFile<T>(
    input: { entityType: StorageMutationEntityType; entityId: string; sourcePath: string; mimeType?: string },
    commit: (transaction: DatabaseTransaction, file: StoredFile) => T
  ): Promise<T> {
    return this.gate.withShared(async () => {
      const operationId = randomUUID();
      const staged = await this.files.planFromPath(input.sourcePath, input.mimeType);
      let record = await this.journal.create({
        operationId,
        workspaceId: this.workspaceId,
        operationType: 'create-file',
        entityType: input.entityType,
        entityId: input.entityId,
        storageKey: staged.storageKey,
        stagingId: staged.stagingId,
        expectedSize: staged.size,
        expectedSha256: staged.sha256,
        state: 'COPY_PENDING'
      });
      await this.checkpoint(record.state, record);
      await this.files.stagePlanned(input.sourcePath, staged);
      await this.checkpoint('AFTER_FILE_COPY', record);
      record = await this.transition(record, 'STAGED');
      record = await this.transition(record, 'ACTIVE_RENAME_PENDING');
      const stored = await this.files.commitStaged(staged);
      await this.assertExpectedMetadata(record, 'active');
      record = await this.transition(record, 'FILE_ACTIVE');
      record = await this.transition(record, 'DB_COMMIT_PENDING');
      const result = await this.database.transaction((transaction) => commit(transaction, stored));
      record = await this.transition(record, 'DB_COMMITTED');
      record = await this.transition(record, 'COMPLETED');
      await this.checkpoint('AFTER_COMPLETED_BEFORE_REMOVE', record);
      await this.journal.removeCompleted(record);
      return result;
    });
  }

  public deleteFile<T>(input: MutationEntityInput, commit: (transaction: DatabaseTransaction) => T): Promise<T> {
    return this.moveAndCommit('delete-file', input, 'active', 'FILE_ACTIVE', 'TRASH_RENAME_PENDING', 'FILE_IN_TRASH', commit);
  }

  public restoreFile<T>(input: MutationEntityInput, commit: (transaction: DatabaseTransaction) => T): Promise<T> {
    return this.moveAndCommit('restore-file', input, 'trash', 'FILE_IN_TRASH', 'ACTIVE_RENAME_PENDING', 'FILE_ACTIVE', commit);
  }

  public async recoverPending(databasePath: string): Promise<void> {
    const current = this.gate.currentToken();
    if (!current || current.mode !== 'exclusive') {
      throw new WorkspaceMutationRecoveryError('启动恢复必须持有 maintenance exclusive token。');
    }
    await this.files.ensureRecoveryReady();
    const records = await this.journal.scan();
    const databaseRecords = await readAttachmentRecords(databasePath);
    const byEntity = new Map(databaseRecords.map((record) => [`${record.entityType}:${record.entityId}`, record]));
    for (const record of records) {
      if (record.workspaceId !== this.workspaceId) {
        throw new WorkspaceMutationRecoveryError('存储操作 journal 属于其他 workspace。');
      }
      await this.recoverRecord(record, byEntity.get(`${record.entityType}:${record.entityId}`));
    }
    await this.integrity.verify(databasePath);
    await this.files.completeRecovery();
  }

  private moveAndCommit<T>(
    operationType: 'delete-file' | 'restore-file',
    input: MutationEntityInput,
    initialLocation: 'active' | 'trash',
    initialState: 'FILE_ACTIVE' | 'FILE_IN_TRASH',
    pendingState: 'TRASH_RENAME_PENDING' | 'ACTIVE_RENAME_PENDING',
    movedState: 'FILE_IN_TRASH' | 'FILE_ACTIVE',
    commit: (transaction: DatabaseTransaction) => T
  ): Promise<T> {
    return this.gate.withShared(async () => {
      const metadata = await this.files.getMetadataAt(input.storageKey, initialLocation);
      let record = await this.journal.create({
        operationId: randomUUID(),
        workspaceId: this.workspaceId,
        operationType,
        entityType: input.entityType,
        entityId: input.entityId,
        storageKey: input.storageKey,
        stagingId: null,
        expectedSize: metadata.size,
        expectedSha256: metadata.sha256,
        state: initialState
      });
      await this.checkpoint(record.state, record);
      record = await this.transition(record, pendingState);
      if (operationType === 'delete-file') {
        await this.files.delete(input.storageKey);
        await this.assertExpectedMetadata(record, 'trash');
      } else {
        await this.files.restore(input.storageKey);
        await this.assertExpectedMetadata(record, 'active');
      }
      record = await this.transition(record, movedState);
      record = await this.transition(record, 'DB_COMMIT_PENDING');
      const result = await this.database.transaction(commit);
      record = await this.transition(record, 'DB_COMMITTED');
      record = await this.transition(record, 'COMPLETED');
      await this.checkpoint('AFTER_COMPLETED_BEFORE_REMOVE', record);
      await this.journal.removeCompleted(record);
      return result;
    });
  }

  private async recoverRecord(record: StorageMutationRecord, databaseRecord: AttachmentDatabaseRecord | undefined): Promise<void> {
    const locations = await this.files.inspectLocations(record.storageKey, record.stagingId ?? undefined);
    const present = (['active', 'trash', 'staging'] as const).filter((location) => locations[location]);
    if (present.length > 1) {
      throw new WorkspaceMutationRecoveryError(`存储操作 ${record.operationId} 同时存在多个文件副本。`);
    }
    if (databaseRecord) {
      assertDatabaseRecordMatches(record, databaseRecord);
      if (present.length === 0) {
        throw new WorkspaceMutationRecoveryError(`存储操作 ${record.operationId} 的文件不存在。`);
      }
      const source = present[0];
      if (!source) {
        throw new WorkspaceMutationRecoveryError('文件位置状态无效。');
      }
      await this.assertExpectedMetadata(record, source);
      if (databaseRecord.deleted && source === 'active') {
        await this.files.delete(record.storageKey);
      } else if (!databaseRecord.deleted && source === 'trash') {
        await this.files.restore(record.storageKey);
      } else if (source === 'staging') {
        throw new WorkspaceMutationRecoveryError('数据库已提交但文件仍处于 staging，无法唯一恢复。');
      }
    } else {
      if (present.length === 1) {
        const source = present[0];
        if (!source) {
          throw new WorkspaceMutationRecoveryError('文件位置状态无效。');
        }
        await this.assertExpectedMetadata(record, source);
        await this.files.quarantine(record.storageKey, record.operationId, source, record.stagingId ?? undefined);
      }
    }
    const completed = await this.journal.completeRecovered(record);
    await this.journal.removeCompleted(completed);
  }

  private async assertExpectedMetadata(record: StorageMutationRecord, location: StoredFileLocation): Promise<void> {
    const metadata = await this.files.getMetadataAt(record.storageKey, location, record.stagingId ?? undefined);
    if (metadata.size !== record.expectedSize || metadata.sha256 !== record.expectedSha256) {
      throw new WorkspaceMutationRecoveryError(`存储操作 ${record.operationId} 的文件大小或哈希不匹配。`);
    }
  }

  private async transition(record: StorageMutationRecord, state: StorageMutationState): Promise<StorageMutationRecord> {
    const next = await this.journal.transition(record, state);
    await this.checkpoint(next.state, next);
    return next;
  }

  private async checkpoint(checkpoint: MutationCheckpoint, record: StorageMutationRecord | null): Promise<void> {
    await this.faultInjector?.(checkpoint, record);
  }
}

function assertDatabaseRecordMatches(record: StorageMutationRecord, databaseRecord: AttachmentDatabaseRecord): void {
  if (
    databaseRecord.storageKey !== record.storageKey ||
    databaseRecord.size !== record.expectedSize ||
    databaseRecord.sha256 !== record.expectedSha256
  ) {
    throw new WorkspaceMutationRecoveryError(`存储操作 ${record.operationId} 与数据库附件元数据不一致。`);
  }
}

