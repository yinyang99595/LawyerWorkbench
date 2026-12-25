import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaseService } from '../cases/case-service';
import { DatabaseConnection } from '../database/database-connection';
import { LocalFileStorageService } from '../storage/file-storage-service';
import { StorageMutationJournal } from '../storage/storage-mutation-journal';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { WorkspaceMutationCoordinator } from '../storage/workspace-mutation-coordinator';
import { DocumentService } from './document-service';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const caseInput = { caseName: '文书测试案件', caseNumber: null, caseType: '民事', status: '审理中' as const, court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, primaryClientId: null };

describe('DocumentService', () => {
  it('creates, lists, archives, deletes, restores and persists documents with their file hash', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-documents-')); roots.push(root); const databasePath = join(root, 'data', 'workbench.db'); const fixture = createStorageFixture(root, databasePath); const { database, files, mutations } = fixture; await database.initialize(); const cases = new CaseService(database); const record = await cases.create(caseInput); const documents = new DocumentService(database, files, mutations);
    const sourcePath = join(root, '民事起诉状.txt'); const contents = Buffer.from('document body must remain local'); await writeFile(sourcePath, contents); const upload = await documents.prepareUpload(sourcePath);
    const created = await documents.create({ caseId: record.id, title: '民事起诉状', documentType: '起诉状', documentDate: '2026-03-10', status: '草稿', description: null, notes: null, uploadToken: upload.uploadToken });
    expect(created.sha256).toBe(createHash('sha256').update(contents).digest('hex')); expect(await files.exists(created.storageKey)).toBe(true); expect((await documents.list({ caseId: record.id, query: '起诉', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(1);
    await documents.archive(created); expect((await documents.list({ caseId: record.id, query: '', scope: 'archived', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(1); await documents.unarchive(created); await documents.remove(created); expect(await files.exists(created.storageKey)).toBe(false); const restored = await documents.restore(created); expect(restored.deletedAt).toBeNull(); expect(await files.calculateHash(created.storageKey)).toBe(created.sha256);
    await database.close(); const reopened = new DatabaseConnection(databasePath, undefined, undefined, fixture.gate); const reopenedMutations = new WorkspaceMutationCoordinator(workspaceId, reopened, files, fixture.journal); await reopened.initialize(); expect((await new DocumentService(reopened, files, reopenedMutations).get(created.id))?.sha256).toBe(created.sha256); await reopened.close();
  });

  it('reads plain-text content in-app with type, size and integrity guards', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-documents-')); roots.push(root); const databasePath = join(root, 'data', 'workbench.db'); const { database, files, mutations } = createStorageFixture(root, databasePath); await database.initialize(); const cases = new CaseService(database); const record = await cases.create(caseInput); const documents = new DocumentService(database, files, mutations);
    const textPath = join(root, '庭审笔记.txt'); await writeFile(textPath, Buffer.from('第一次庭审笔记\n双方交换证据。', 'utf8'));
    const upload = await documents.prepareUpload(textPath);
    const created = await documents.create({ caseId: record.id, title: '庭审笔记', documentType: '其他', documentDate: null, status: '草稿', description: null, notes: null, uploadToken: upload.uploadToken });
    const content = await documents.readContent({ id: created.id });
    expect(content.mimeType).toBe('text/plain');
    expect(content.content).toContain('双方交换证据');

    const pdfPath = join(root, '证据.pdf'); await writeFile(pdfPath, Buffer.from('%PDF-1.4 fake'));
    const pdfUpload = await documents.prepareUpload(pdfPath);
    const pdf = await documents.create({ caseId: record.id, title: '证据扫描件', documentType: '证据材料', documentDate: null, status: '草稿', description: null, notes: null, uploadToken: pdfUpload.uploadToken });
    await expect(documents.readContent({ id: pdf.id })).rejects.toThrow('不支持应用内阅读');

    await documents.remove(created);
    await expect(documents.readContent({ id: created.id })).rejects.toThrow('已删除文书不能阅读');

    await documents.restore(created);
    const { unlink } = await import('node:fs/promises');
    await unlink(files.getFilePath(created.storageKey));
    await expect(documents.readContent({ id: created.id })).rejects.toThrow('原文件缺失');
    await database.close();
  });

  it('purges a stored file when document database creation fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-documents-')); roots.push(root); const databasePath = join(root, 'data', 'workbench.db'); const { database, files, mutations, gate } = createStorageFixture(root, databasePath); await database.initialize(); const documents = new DocumentService(database, files, mutations); const sourcePath = join(root, 'draft.txt'); await writeFile(sourcePath, 'draft'); const upload = await documents.prepareUpload(sourcePath);
    await expect(documents.create({ caseId: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', title: '无效案件文书', documentType: '其他', documentDate: null, status: '草稿', description: null, notes: null, uploadToken: upload.uploadToken })).rejects.toThrow('案件');
    await gate.withExclusive(() => mutations.recoverPending(databasePath));
    const objects = await (await import('node:fs/promises')).readdir(join(root, 'files', 'objects'), { recursive: true }); expect(objects.filter((entry) => entry.includes('-'))).toEqual([]); expect((await (await import('node:fs/promises')).readdir(join(root, 'files', '.recovery-orphans'))).length).toBe(1); await database.close();
  });
});

const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';

function createStorageFixture(root: string, databasePath: string) {
  const gate = new WorkspaceMaintenanceGate();
  const database = new DatabaseConnection(databasePath, undefined, undefined, gate);
  const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
  const journal = new StorageMutationJournal(join(root, '.maintenance'));
  const mutations = new WorkspaceMutationCoordinator(workspaceId, database, files, journal);
  return { gate, database, files, journal, mutations };
}
