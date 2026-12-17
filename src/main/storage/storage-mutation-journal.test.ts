import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StorageMutationJournal, StorageMutationJournalError } from './storage-mutation-journal';

const roots: string[] = [];
const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';
const operationId = 'e3af1902-81df-4b23-b6fa-e8efbc2d70ca';

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('StorageMutationJournal', () => {
  it('persists checksummed state transitions and removes only completed records', async () => {
    const journal = await createJournal();
    let record = await journal.create({
      operationId,
      workspaceId,
      operationType: 'delete-file',
      entityType: 'document',
      entityId: '89d5e9da-a0cc-4214-999f-15bb4aee6d53',
      storageKey: 'objects/aa/80af49dc-6c14-4913-aa5a-d12561e716ca',
      stagingId: null,
      expectedSize: 12,
      expectedSha256: 'a'.repeat(64),
      state: 'FILE_ACTIVE'
    });
    await expect(journal.removeCompleted(record)).rejects.toBeInstanceOf(StorageMutationJournalError);
    for (const state of ['TRASH_RENAME_PENDING', 'FILE_IN_TRASH', 'DB_COMMIT_PENDING', 'DB_COMMITTED', 'COMPLETED'] as const) {
      record = await journal.transition(record, state);
    }
    expect(await journal.scan()).toEqual([record]);
    await journal.removeCompleted(record);
    expect(await journal.scan()).toEqual([]);
  });

  it('rejects a truncated journal and a checksum mismatch', async () => {
    const journal = await createJournal();
    const record = await journal.create({
      operationId,
      workspaceId,
      operationType: 'create-file',
      entityType: 'document',
      entityId: '89d5e9da-a0cc-4214-999f-15bb4aee6d53',
      storageKey: 'objects/aa/80af49dc-6c14-4913-aa5a-d12561e716ca',
      stagingId: '1e6f8089-ad46-4894-8ef5-f808f68931b5',
      expectedSize: 12,
      expectedSha256: 'a'.repeat(64),
      state: 'COPY_PENDING'
    });
    const path = journal.getPath(record.operationId);
    await writeFile(path, '{', 'utf8');
    await expect(journal.scan()).rejects.toBeInstanceOf(StorageMutationJournalError);

    await rm(path);
    const recreated = await journal.create({ ...record, state: 'COPY_PENDING' });
    const damaged = JSON.parse(await readFile(journal.getPath(recreated.operationId), 'utf8')) as Record<string, unknown>;
    damaged.expectedSize = 999;
    await writeFile(journal.getPath(recreated.operationId), JSON.stringify(damaged), 'utf8');
    await expect(journal.scan()).rejects.toBeInstanceOf(StorageMutationJournalError);
  });

  it('rejects skipped and reversed state transitions', async () => {
    const journal = await createJournal();
    const record = await journal.create({
      operationId,
      workspaceId,
      operationType: 'restore-file',
      entityType: 'evidence-file',
      entityId: '89d5e9da-a0cc-4214-999f-15bb4aee6d53',
      storageKey: 'objects/aa/80af49dc-6c14-4913-aa5a-d12561e716ca',
      stagingId: null,
      expectedSize: 12,
      expectedSha256: 'a'.repeat(64),
      state: 'FILE_IN_TRASH'
    });

    await expect(journal.transition(record, 'FILE_ACTIVE')).rejects.toBeInstanceOf(StorageMutationJournalError);
    await expect(journal.transition(record, 'STAGED')).rejects.toBeInstanceOf(StorageMutationJournalError);
  });
});

async function createJournal(): Promise<StorageMutationJournal> {
  const root = await mkdtemp(join(tmpdir(), 'plw-journal-'));
  roots.push(root);
  return new StorageMutationJournal(join(root, '.maintenance'));
}
