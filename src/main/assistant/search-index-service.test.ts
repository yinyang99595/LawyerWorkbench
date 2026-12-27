import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaseService } from '../cases/case-service';
import { ClientService } from '../clients/client-service';
import { DatabaseConnection, type SqlParameter } from '../database/database-connection';
import { MigrationService } from '../database/migration-service';
import { migrations } from '../database/migrations';
import { EvidenceIssueService } from '../evidence/evidence-issue-service';
import type { FileStorageService } from '../storage/file-storage-service';
import { TaskCalendarService } from '../tasks/task-calendar-service';
import { SearchIndexService } from './search-index-service';

type Row = Record<string, SqlParameter>;
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const longDocumentText = [
  '材料甲正文第一段：双方于二〇二六年五月八日交付房屋钥匙，买方现场查验门窗与水电表读数，并在交接单上签字确认。',
  '材料甲正文第二段：交付时双方签署房屋交接单，约定尾款在过户完成后三日内支付，逾期按日万分之五计违约金。',
  '材料甲正文第三段：买方提出厨房墙面存在渗水痕迹，卖方承诺在五月十五日前修复并复验，费用由卖方自行承担。',
  '材料甲正文第四段：关于违约金，合同约定逾期交付按日万分之五计算，但未填写起算日，双方对此存在不同理解。',
  '材料甲正文第五段：卖方保留一份钥匙交接清单原件，见证人为物业工作人员，清单记载水表初始读数为零。',
  '材料甲正文第六段：双方确认物业费结算至交付当日，后续费用由买方承担，装修押金由买方向物业另行结算。',
  '材料甲正文第七段：买方称其从未收到房屋质量保证书与住宅使用说明书，卖方称已随钥匙一并交付并留存签收条。',
  '材料甲正文第八段：中介工作人员回忆，签约当天双方曾口头讨论过延迟交房的可能性，但没有形成书面补充协议。',
  '材料甲正文第九段：房屋所有权转移登记申请材料已经递交，登记机构要求补充原始购房发票复印件。',
  '材料甲正文第十段：卖方称尾款支付期限应以过户完成日起算，买方认为应自交接单签署之日起算。',
  '材料甲正文第十一段：买方已支付大部分购房款，剩余尾款金额与支付日期仍有争议，需要银行流水进一步核对。',
  '材料甲正文第十二段：本材料由买方代理人整理，所述内容以交接单、转账回单和物业记录为主要依据。'
].map((paragraph) => paragraph.repeat(2)).join('\n\n');
const updatedDocumentText = '更新后的文书正文：关键条款改为仲裁管辖，争议解决地点为虚构市仲裁委员会。';
const evidenceAttachmentText = '转账回单正文：二〇二六年五月十日付款人向收款人转账人民币五十万元，附言为购房尾款。';

function fakeFiles(files: Map<string, string>): FileStorageService {
  return {
    read: async (key: string) => {
      const content = files.get(key);
      if (content === undefined) throw new Error('missing-file');
      return Buffer.from(content, 'utf8');
    }
  } as unknown as FileStorageService;
}

async function createFixture(root: string, files = new Map<string, string>()) {
  const database = new DatabaseConnection(join(root, 'data', 'workbench.db'));
  expect(await database.initialize()).toBe(11);
  const cases = new CaseService(database);
  const clients = new ClientService(database);
  const evidence = new EvidenceIssueService(database);
  const tasks = new TaskCalendarService(database);
  const indexer = new SearchIndexService(database, fakeFiles(files));

  const client = await clients.create({ name: '甲委托人（虚构）', clientType: '个人', phone: '13800000000', email: null, address: null, notes: '客户备注-甲' });
  const caseRecord = await cases.create({
    caseName: '甲案（虚构）', caseNumber: '甲-2026-001', caseType: '民事', status: '审理中', court: '甲虚构法院', judge: '甲法官',
    filingDate: '2026-05-01', hearingDate: '2026-06-01', amount: '1200000', description: '房屋买卖纠纷', notes: '甲案内部备注-红线', primaryClientId: client.id
  });
  const now = new Date().toISOString();
  const docId = randomUUID();
  const docKey = 'objects/aa/11111111-1111-4111-8111-111111111111';
  files.set(docKey, longDocumentText);
  await database.transaction((tx) => tx.run(
    `INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
    [docId, caseRecord.id, '交付说明', '书证', '2026-05-08', '已定稿', '房屋交付书面说明', '文书内部备注-交付争议', docKey, '交付说明.txt', 'text/plain', Buffer.byteLength(longDocumentText), 'hash-doc', now, now]
  ));

  const evidenceRecord = await evidence.createEvidence({
    caseId: caseRecord.id, title: '转账回单（虚构）', evidenceType: '书证', source: '虚构银行', description: '尾款支付凭证', obtainedDate: '2026-05-10',
    status: '已整理', authenticityStatus: '未审查', relevanceStatus: '未评价', admissibilityStatus: '未评价', notes: '证据备注-转账'
  });
  const fileKey = 'objects/bb/22222222-2222-4222-8222-222222222222';
  files.set(fileKey, evidenceAttachmentText);
  await database.transaction((tx) => tx.run(
    `INSERT INTO evidence_files (id, evidence_id, storage_key, original_file_name, mime_type, file_size, sha256, created_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    [randomUUID(), evidenceRecord.id, fileKey, '转账回单.txt', 'text/plain', Buffer.byteLength(evidenceAttachmentText), 'hash-file', now]
  ));

  const issue = await evidence.createIssue({ caseId: caseRecord.id, title: '合同效力争议', description: '交付与签收时间不一致', status: '待分析', priority: '高', notes: '焦点备注-违约金' });
  await evidence.link({ issueId: issue.id, evidenceId: evidenceRecord.id, relationType: '支持', strength: '强', proofDescription: '回单证明付款时间', notes: '关联备注-五月十日付款' });
  const caseTask = await tasks.createTask({ caseId: caseRecord.id, title: '提交补充证据', status: '待处理', priority: '高', dueDate: '2026-06-15', description: '提交转账回单原件', notes: '任务备注-原件核对', sourceType: null, sourceId: null });
  const standaloneTask = await tasks.createTask({ caseId: null, title: '整理个人待办', status: '待处理', priority: '普通', dueDate: '2026-06-20', description: '独立待办描述', notes: null, sourceType: null, sourceId: null });
  const event = await tasks.createEvent({ caseId: caseRecord.id, title: '甲案庭前会议', eventType: '庭审', startAt: '2026-06-01T01:00:00.000Z', endAt: '2026-06-01T02:00:00.000Z', notes: '日程备注-携带原件' });

  return { database, cases, clients, evidence, tasks, indexer, files, client, caseRecord, docId, evidenceRecord, issue, caseTask, standaloneTask, event, docKey, fileKey };
}

describe('SearchIndexService', () => {
  it('indexes all existing source types with paragraph chunks, notes and readable txt attachments', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-search-index-')); roots.push(root);
    const fixture = await createFixture(root);
    const { database, indexer, caseRecord, docId, evidenceRecord, issue, caseTask, standaloneTask, event, client } = fixture;

    expect(await indexer.getStats()).toMatchObject({ chunkCount: 0, sourceCount: 0, initialized: false });
    const dirty = await indexer.flushDirty();
    expect(dirty.failed).toBe(0);
    expect(dirty.indexed).toBe(8);

    const stats = await indexer.getStats();
    expect(stats.initialized).toBe(false);
    expect(stats.sourceCount).toBe(8);
    expect(stats.dirtyCount).toBe(0);

    const chunks = await database.read((tx) => tx.select<Row>('SELECT * FROM search_chunks ORDER BY source_type, source_id, chunk_index'));
    const documentChunks = chunks.filter((chunk) => chunk.source_type === 'document');
    expect(documentChunks.length).toBeGreaterThanOrEqual(2);
    for (const [index, chunk] of documentChunks.entries()) {
      expect(String(chunk.text).length).toBeLessThanOrEqual(800);
      if (index < documentChunks.length - 1) expect(String(chunk.text).length).toBeGreaterThanOrEqual(500);
      expect(chunk.case_id).toBe(caseRecord.id);
      expect(chunk.source_title).toBe('交付说明');
    }
    expect(documentChunks.map((chunk) => chunk.text).join('\n')).toContain('房屋交接单');
    expect(chunks.find((chunk) => chunk.source_type === 'case' && chunk.source_id === caseRecord.id)?.text).toContain('甲案内部备注-红线');
    expect(chunks.find((chunk) => chunk.source_type === 'client' && chunk.source_id === client.id)?.text).toContain('关联案件：甲案（虚构）');
    expect(chunks.find((chunk) => chunk.source_type === 'document' && chunk.source_id === docId)?.text).toContain('文书内部备注-交付争议');
    expect(chunks.find((chunk) => chunk.source_type === 'evidence' && chunk.source_id === evidenceRecord.id)?.text).toContain('购房尾款');
    expect(chunks.find((chunk) => chunk.source_type === 'issue' && chunk.source_id === issue.id)?.text).toContain('关联备注-五月十日付款');
    expect(chunks.find((chunk) => chunk.source_type === 'task' && chunk.source_id === caseTask.id)?.text).toContain('任务备注-原件核对');
    expect(chunks.find((chunk) => chunk.source_type === 'task' && chunk.source_id === standaloneTask.id)?.case_id).toBeNull();
    expect(chunks.find((chunk) => chunk.source_type === 'calendar_event' && chunk.source_id === event.id)?.text).toContain('日程备注-携带原件');

    await database.close();
  });

  it('incrementally refreshes changed sources and removes/restores chunks on archive and delete', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-search-sync-')); roots.push(root);
    const fixture = await createFixture(root);
    const { database, cases, evidence, tasks, indexer, files, caseRecord, docId, evidenceRecord, caseTask, standaloneTask, event, docKey } = fixture;
    await indexer.flushDirty();

    files.set(docKey, updatedDocumentText);
    const updatedFileBuffer = Buffer.from(updatedDocumentText, 'utf8');
    const now = new Date().toISOString();
    await database.transaction((tx) => {
      tx.run('UPDATE documents SET title=?, notes=?, file_size=?, updated_at=? WHERE id=?', ['更新后的交付说明', '更新备注-仲裁条款', updatedFileBuffer.length, now, docId]);
    });
    const incremental = await indexer.flushDirty();
    expect(incremental.processed).toBe(1);
    expect(incremental.indexed).toBe(1);
    const docTexts = await database.read((tx) => tx.select<{ text: string }>("SELECT text FROM search_chunks WHERE source_type='document' AND source_id=?", [docId]).map((row) => row.text));
    expect(docTexts.join('\n')).toContain('仲裁管辖');
    expect(docTexts.join('\n')).not.toContain('房屋交接单');
    expect(docTexts.join('\n')).toContain('更新备注-仲裁条款');

    await database.transaction((tx) => tx.run("UPDATE documents SET archived_at=?, status='已归档', updated_at=? WHERE id=?", [now, now, docId]));
    expect((await indexer.flushDirty()).removed).toBe(1);
    expect(await countChunks(database, 'document', docId)).toBe(0);
    await database.transaction((tx) => tx.run("UPDATE documents SET archived_at=NULL, status='已定稿', updated_at=? WHERE id=?", [now, docId]));
    expect((await indexer.flushDirty()).indexed).toBe(1);
    expect(await countChunks(database, 'document', docId)).toBeGreaterThan(0);

    await evidence.archiveEvidence({ id: evidenceRecord.id });
    expect((await indexer.flushDirty()).removed).toBe(1);
    expect(await countChunks(database, 'evidence', evidenceRecord.id)).toBe(0);
    await evidence.unarchiveEvidence({ id: evidenceRecord.id });
    expect((await indexer.flushDirty()).indexed).toBe(1);
    expect(await countChunks(database, 'evidence', evidenceRecord.id)).toBeGreaterThan(0);

    await database.transaction((tx) => tx.run('UPDATE evidence_files SET deleted_at=? WHERE evidence_id=?', [now, evidenceRecord.id]));
    expect((await indexer.flushDirty()).indexed).toBe(1);
    const evidenceAfterFileRemoval = await database.read((tx) => tx.select<{ text: string }>("SELECT text FROM search_chunks WHERE source_type='evidence' AND source_id=?", [evidenceRecord.id]).map((row) => row.text).join('\n'));
    expect(evidenceAfterFileRemoval).toContain('证据备注-转账');
    expect(evidenceAfterFileRemoval).not.toContain('购房尾款');
    await database.transaction((tx) => tx.run('UPDATE evidence_files SET deleted_at=NULL WHERE evidence_id=?', [evidenceRecord.id]));
    expect((await indexer.flushDirty()).indexed).toBe(1);
    const evidenceAfterFileRestore = await database.read((tx) => tx.select<{ text: string }>("SELECT text FROM search_chunks WHERE source_type='evidence' AND source_id=?", [evidenceRecord.id]).map((row) => row.text).join('\n'));
    expect(evidenceAfterFileRestore).toContain('购房尾款');

    await cases.archive({ id: caseRecord.id });
    expect((await indexer.flushDirty()).removed).toBeGreaterThanOrEqual(1);
    const caseScoped = await database.read((tx) => tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM search_chunks WHERE case_id=?', [caseRecord.id])[0]?.total ?? 0);
    expect(Number(caseScoped)).toBe(0);
    expect(await countChunks(database, 'task', standaloneTask.id)).toBeGreaterThan(0);
    expect(await countChunks(database, 'client', fixture.client.id)).toBeGreaterThan(0);

    await cases.unarchive({ id: caseRecord.id });
    const restored = await indexer.flushDirty();
    expect(restored.failed).toBe(0);
    expect(await countChunks(database, 'case', caseRecord.id)).toBeGreaterThan(0);
    expect(await countChunks(database, 'document', docId)).toBeGreaterThan(0);
    expect(await countChunks(database, 'evidence', evidenceRecord.id)).toBeGreaterThan(0);
    expect(await countChunks(database, 'task', caseTask.id)).toBeGreaterThan(0);
    expect(await countChunks(database, 'calendar_event', event.id)).toBeGreaterThan(0);

    await tasks.removeTask({ id: caseTask.id });
    await indexer.flushDirty();
    expect(await countChunks(database, 'task', caseTask.id)).toBe(0);
    await tasks.restoreTask({ id: caseTask.id });
    await indexer.flushDirty();
    expect(await countChunks(database, 'task', caseTask.id)).toBeGreaterThan(0);

    await tasks.removeEvent({ id: event.id });
    await indexer.flushDirty();
    expect(await countChunks(database, 'calendar_event', event.id)).toBe(0);

    await cases.remove({ id: caseRecord.id });
    await indexer.flushDirty();
    expect(Number(await database.read((tx) => tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM search_chunks WHERE case_id=?', [caseRecord.id])[0]?.total ?? 0))).toBe(0);
    expect(await countChunks(database, 'task', standaloneTask.id)).toBeGreaterThan(0);
    await cases.restore({ id: caseRecord.id });
    await indexer.flushDirty();
    expect(await countChunks(database, 'document', docId)).toBeGreaterThan(0);

    await database.close();
  });

  it('rebuilds existing schema 10 data into schema 11 on first initialization and persists across reopen', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-search-upgrade-'));
    roots.push(root);
    const path = join(root, 'data', 'workbench.db');
    const files = new Map<string, string>();
    const docKey = 'objects/cc/33333333-3333-4333-8333-333333333333';
    const legacyText = '旧工作区已存在的文书正文：原告在二〇二五年十二月提交付款凭证与催告函。';
    files.set(docKey, legacyText);
    const now = new Date().toISOString();
    const caseId = randomUUID();
    const docId = randomUUID();

    const legacy = new DatabaseConnection(path, new MigrationService(migrations.slice(0, 10)));
    expect(await legacy.initialize()).toBe(10);
    await legacy.transaction((tx) => {
      tx.run(
        "INSERT INTO cases (id, case_name, case_type, status, description, notes, created_at, updated_at) VALUES (?, '旧案（虚构）', '民事', '审理中', '旧案描述', '旧案备注', ?, ?)",
        [caseId, now, now]
      );
      tx.run(
        `INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at)
         VALUES (?, ?, '旧付款凭证', '书证', '2025-12-01', '已定稿', NULL, NULL, ?, '旧付款凭证.txt', 'text/plain', ?, 'legacy-hash', NULL, ?, ?, NULL)`,
        [docId, caseId, docKey, Buffer.byteLength(legacyText), now, now]
      );
    });
    await legacy.close();

    const upgraded = new DatabaseConnection(path);
    expect(await upgraded.initialize()).toBe(11);
    const indexer = new SearchIndexService(upgraded, fakeFiles(files));
    const first = await indexer.ensureInitialized();
    expect(first.rebuilt).toBe(true);
    expect(first.summary.indexed).toBe(2);
    expect(await countChunks(upgraded, 'document', docId)).toBeGreaterThan(0);
    const docText = await upgraded.read((tx) => tx.select<{ text: string }>("SELECT text FROM search_chunks WHERE source_type='document' AND source_id=?", [docId]).map((row) => row.text).join('\n'));
    expect(docText).toContain('付款凭证与催告函');
    expect(await indexer.getStats()).toMatchObject({ initialized: true, dirtyCount: 0 });

    const taskId = randomUUID();
    await upgraded.transaction((tx) => tx.run(
      "INSERT INTO tasks (id, case_id, title, status, priority, due_date, description, notes, created_at, updated_at) VALUES (?, ?, '重启后待同步任务', '待处理', '中', NULL, NULL, '重启备注', ?, ?)",
      [taskId, caseId, now, now]
    ));
    await upgraded.close();

    const reopened = new DatabaseConnection(path);
    expect(await reopened.initialize()).toBe(11);
    const reopenedIndexer = new SearchIndexService(reopened, fakeFiles(files));
    const second = await reopenedIndexer.ensureInitialized();
    expect(second.rebuilt).toBe(false);
    expect(second.summary.indexed).toBe(1);
    expect(await countChunks(reopened, 'task', taskId)).toBe(1);

    await reopened.transaction((tx) => tx.run("UPDATE search_chunks SET text='被破坏的索引文本' WHERE source_type='document' AND source_id=?", [docId]));
    const rebuilt = await reopenedIndexer.rebuildAll();
    expect(rebuilt.failed).toBe(0);
    const repaired = await reopened.read((tx) => tx.select<{ text: string }>("SELECT text FROM search_chunks WHERE source_type='document' AND source_id=?", [docId]).map((row) => row.text).join('\n'));
    expect(repaired).toContain('付款凭证与催告函');
    expect(await reopenedIndexer.getStats()).toMatchObject({ initialized: true, dirtyCount: 0 });
    await reopened.close();
  });
});

async function countChunks(database: DatabaseConnection, sourceType: string, sourceId: string): Promise<number> {
  return database.read((tx) => Number(tx.select<{ total: number }>(
    'SELECT COUNT(*) AS total FROM search_chunks WHERE source_type=? AND source_id=?',
    [sourceType, sourceId]
  )[0]?.total ?? 0));
}