import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const storageMutationOperations = ['create-file', 'delete-file', 'restore-file'] as const;
export const storageMutationEntityTypes = ['document', 'evidence-file'] as const;
export const storageMutationStates = [
  'COPY_PENDING',
  'STAGED',
  'ACTIVE_RENAME_PENDING',
  'FILE_ACTIVE',
  'TRASH_RENAME_PENDING',
  'FILE_IN_TRASH',
  'DB_COMMIT_PENDING',
  'DB_COMMITTED',
  'COMPLETED'
] as const;

const payloadSchema = z.object({
  journalVersion: z.literal(1),
  operationId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  operationType: z.enum(storageMutationOperations),
  entityType: z.enum(storageMutationEntityTypes),
  entityId: z.string().uuid(),
  storageKey: z.string().min(1),
  stagingId: z.string().uuid().nullable(),
  expectedSize: z.number().int().nonnegative(),
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  state: z.enum(storageMutationStates),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

const recordSchema = payloadSchema.extend({ checksum: z.string().regex(/^[a-f0-9]{64}$/) });

export type StorageMutationOperation = typeof storageMutationOperations[number];
export type StorageMutationEntityType = typeof storageMutationEntityTypes[number];
export type StorageMutationState = typeof storageMutationStates[number];
export type StorageMutationRecord = z.infer<typeof recordSchema>;

export class StorageMutationJournalError extends Error {}

export class StorageMutationJournal {
  private readonly directory: string;

  public constructor(maintenanceRoot: string) {
    this.directory = join(maintenanceRoot, 'storage-mutations');
  }

  public async create(input: {
    operationId: string;
    workspaceId: string;
    operationType: StorageMutationOperation;
    entityType: StorageMutationEntityType;
    entityId: string;
    storageKey: string;
    stagingId: string | null;
    expectedSize: number;
    expectedSha256: string;
    state: StorageMutationState;
  }): Promise<StorageMutationRecord> {
    assertInitialState(input.operationType, input.state);
    const now = new Date().toISOString();
    const payload = payloadSchema.parse({ journalVersion: 1, ...input, createdAt: now, updatedAt: now });
    const record = withChecksum(payload);
    await this.write(record, true);
    return record;
  }

  public async transition(record: StorageMutationRecord, state: StorageMutationState): Promise<StorageMutationRecord> {
    assertTransition(record.operationType, record.state, state);
    const payload = payloadSchema.parse({ ...withoutChecksum(record), state, updatedAt: new Date().toISOString() });
    const next = withChecksum(payload);
    await this.write(next, false);
    return next;
  }

  public async completeRecovered(record: StorageMutationRecord): Promise<StorageMutationRecord> {
    const payload = payloadSchema.parse({ ...withoutChecksum(record), state: 'COMPLETED', updatedAt: new Date().toISOString() });
    const next = withChecksum(payload);
    await this.write(next, false);
    return next;
  }

  public async removeCompleted(record: StorageMutationRecord): Promise<void> {
    if (record.state !== 'COMPLETED') {
      throw new StorageMutationJournalError('未完成的存储操作 journal 不能删除。');
    }
    await rm(this.getPath(record.operationId), { force: true });
    await syncDirectory(this.directory);
  }

  public async scan(): Promise<StorageMutationRecord[]> {
    await mkdir(this.directory, { recursive: true });
    const entries = await readdir(this.directory, { withFileTypes: true });
    const records: StorageMutationRecord[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) {
        continue;
      }
      records.push(await this.read(join(this.directory, entry.name)));
    }
    return records.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  public getPath(operationId: string): string {
    z.string().uuid().parse(operationId);
    return join(this.directory, `${operationId}.json`);
  }

  private async read(path: string): Promise<StorageMutationRecord> {
    try {
      const value = recordSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      const payload = payloadSchema.parse(withoutChecksum(value));
      if (checksum(payload) !== value.checksum) {
        throw new Error('checksum mismatch');
      }
      return value;
    } catch {
      throw new StorageMutationJournalError(`存储操作 journal 已损坏：${path}`);
    }
  }

  private async write(record: StorageMutationRecord, exclusive: boolean): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const path = this.getPath(record.operationId);
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    const handle = await open(temporaryPath, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(record, null, 2), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (exclusive) {
      try {
        await open(path, 'wx', 0o600).then((reservation) => reservation.close());
      } catch {
        await rm(temporaryPath, { force: true });
        throw new StorageMutationJournalError('存储操作 journal 已存在，拒绝重复 operationId。');
      }
      await rm(path, { force: true });
    }
    try {
      await rename(temporaryPath, path);
      await syncDirectory(dirname(path));
    } catch (error) {
      await rm(temporaryPath, { force: true });
      throw error;
    }
  }
}

function assertTransition(operation: StorageMutationOperation, current: StorageMutationState, next: StorageMutationState): void {
  const paths: Record<StorageMutationOperation, StorageMutationState[]> = {
    'create-file': ['COPY_PENDING', 'STAGED', 'ACTIVE_RENAME_PENDING', 'FILE_ACTIVE', 'DB_COMMIT_PENDING', 'DB_COMMITTED', 'COMPLETED'],
    'delete-file': ['FILE_ACTIVE', 'TRASH_RENAME_PENDING', 'FILE_IN_TRASH', 'DB_COMMIT_PENDING', 'DB_COMMITTED', 'COMPLETED'],
    'restore-file': ['FILE_IN_TRASH', 'ACTIVE_RENAME_PENDING', 'FILE_ACTIVE', 'DB_COMMIT_PENDING', 'DB_COMMITTED', 'COMPLETED']
  };
  const sequence = paths[operation];
  if (sequence.indexOf(next) !== sequence.indexOf(current) + 1) {
    throw new StorageMutationJournalError(`非法 journal 状态转换：${current} -> ${next}`);
  }
}

function assertInitialState(operation: StorageMutationOperation, state: StorageMutationState): void {
  const expected: Record<StorageMutationOperation, StorageMutationState> = {
    'create-file': 'COPY_PENDING',
    'delete-file': 'FILE_ACTIVE',
    'restore-file': 'FILE_IN_TRASH'
  };
  if (state !== expected[operation]) {
    throw new StorageMutationJournalError(`存储操作 ${operation} 的初始状态 ${state} 无效。`);
  }
}

function withChecksum<T extends Record<string, unknown>>(payload: T): T & { checksum: string } {
  return { ...payload, checksum: checksum(payload) };
}

function withoutChecksum<T extends { checksum: string }>(record: T): Omit<T, 'checksum'> {
  const { checksum: storedChecksum, ...payload } = record;
  void storedChecksum;
  return payload;
}

function checksum(payload: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function syncDirectory(path: string): Promise<void> {
  try {
    const handle = await open(path, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Windows Node builds may reject directory handles; journal files themselves are flushed.
  }
}
