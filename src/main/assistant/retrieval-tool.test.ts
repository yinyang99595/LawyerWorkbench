import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AssistantToolName } from '../../shared/assistant';
import { CaseService } from '../cases/case-service';
import { DatabaseConnection, type SqlParameter } from '../database/database-connection';
import { EvidenceIssueService } from '../evidence/evidence-issue-service';
import { ApplicationLogger } from '../logging/logger';
import type { FileStorageService } from '../storage/file-storage-service';
import { TaskCalendarService } from '../tasks/task-calendar-service';
import { RetrievalService, scoreChunkForQuery, tokenizeSearchQuery } from './retrieval-service';
import { SearchIndexService } from './search-index-service';
import { ToolExecutionError, ToolRegistry } from './tool-registry';

type Row = Record<string, SqlParameter>;
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'plw-assistant-retrieval-')); roots.push(root);
  const db = new DatabaseConnection(join(root, 'data', 'workbench.db'));
  expect(await db.initialize()).toBe(11);
  const cases = new CaseService(db);
  const evidence = new EvidenceIssueService(db);
  const tasks = new TaskCalendarService(db);
  const files = new Map<string, Buffer>();
  const storage = { read: async (key: string) => { const value = files.get(key); if (!value) throw new Error('missing'); return value; } } as unknown as FileStorageService;
  const indexer = new SearchIndexService(db, storage);
  const retrieval = new RetrievalService(db, indexer, () => new Date('2026-12-27T04:00:00.000Z'));
  const logger = new ApplicationLogger(join(root, 'logs'));
  const tools = new ToolRegistry(retrieval, db, logger);

  const caseA = await cases.create({ caseName: '甲案（虚构）', caseNumber: 'A-001', caseType: '民事', status: '审理中', court: '甲法院', judge: '甲法官', filingDate: '2026-05-01', hearingDate: '2026-12-28', amount: '100000', description: '甲案：货款交付争议', notes: '甲案内部策略-只允许甲案', primaryClientId: null });
  const caseB = await cases.create({ caseName: '乙案（虚构）', caseNumber: 'B-001', caseType: '民事', status: '审理中', court: '乙法院', judge: '乙法官', filingDate: '2026-06-01', hearingDate: null, amount: '200000', description: '乙案：租赁签收争议', notes: '乙案内部策略-只允许乙案', primaryClientId: null });
  const ids = {
    docA: 'a1000000-0000-4000-8000-000000000001', docB: 'b1000000-0000-4000-8000-000000000001'
  };
  const textA = '甲案交付说明：双方于 5 月 8 日完成货物交付，买方现场查验并签字。甲案内部正文敏感词“玄武门”。';
  const textB = '乙案签收记录：买方于 5 月 10 日签收货物，并注明包装完好。乙案内部正文敏感词“朱雀门”。';
  files.set('objects/aa/a1.txt', Buffer.from(textA, 'utf8'));
  files.set('objects/bb/b1.txt', Buffer.from(textB, 'utf8'));
  await db.transaction((tx) => {
    tx.run('INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,NULL)',
      [ids.docA, caseA.id, '交付说明', '书证', '2026-05-08', '已定稿', '甲案文书', '甲案文书备注-不许跨案', 'objects/aa/a1.txt', '交付说明.txt', 'text/plain', Buffer.byteLength(textA), 'h1', '2026-12-20T02:00:00.000Z', '2026-12-20T02:00:00.000Z']);
    tx.run('INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,NULL)',
      [ids.docB, caseB.id, '交付说明', '书证', '2026-05-10', '已定稿', '乙案文书', '乙案文书备注-不许跨案', 'objects/bb/b1.txt', '交付说明.txt', 'text/plain', Buffer.byteLength(textB), 'h2', '2026-12-26T02:00:00.000Z', '2026-12-26T02:00:00.000Z']);
  });
  await evidence.createEvidence({ caseId: caseA.id, title: '收据原件', evidenceType: '书证', source: '甲', description: '甲案收据描述', obtainedDate: '2026-05-08', status: '已整理', authenticityStatus: '未审查', relevanceStatus: '未评价', admissibilityStatus: '未评价', notes: '甲案证据备注' });
  await evidence.createEvidence({ caseId: caseB.id, title: '收据原件', evidenceType: '书证', source: '乙', description: '乙案收据描述', obtainedDate: '2026-05-10', status: '已整理', authenticityStatus: '未审查', relevanceStatus: '未评价', admissibilityStatus: '未评价', notes: '乙案证据备注' });
  const taskA = await tasks.createTask({ caseId: caseA.id, title: '甲案提交证据', status: '待处理', priority: '高', dueDate: '2026-12-28', description: '甲案任务描述', notes: null, sourceType: null, sourceId: null });
  const taskB = await tasks.createTask({ caseId: caseB.id, title: '乙案准备质证', status: '待处理', priority: '普通', dueDate: '2026-12-29', description: '乙案任务描述', notes: null, sourceType: null, sourceId: null });
  const standalone = await tasks.createTask({ caseId: null, title: '整理个人待办', status: '待处理', priority: '普通', dueDate: null, description: null, notes: null, sourceType: null, sourceId: null });
  const eventA = await tasks.createEvent({ caseId: caseA.id, title: '甲案庭前会议', eventType: '庭审', startAt: '2026-12-28T01:00:00.000Z', endAt: '2026-12-28T02:00:00.000Z', notes: null });
  const eventB = await tasks.createEvent({ caseId: caseB.id, title: '乙案证据交换', eventType: '会议', startAt: '2026-12-29T01:00:00.000Z', endAt: '2026-12-29T02:00:00.000Z', notes: null });
  await indexer.ensureInitialized();
  await indexer.flushDirty();
  return { root, db, cases, evidence, tasks, indexer, retrieval, tools, logger, logPath: join(root, 'logs', 'application.log'), caseA, caseB, ids, taskA, taskB, standalone, eventA, eventB };
}

describe('RetrievalService', () => {
  it('中文整词/双字切分打分：标题命中高于正文，近期更新略优先', () => {
    const terms = tokenizeSearchQuery('交付说明');
    expect(terms.get('交付说明')).toBe(4.5);
    expect(terms.get('交付')).toBeGreaterThan(0);
    expect(terms.get('说明')).toBeGreaterThan(0);
    const now = new Date('2026-12-27T00:00:00.000Z');
    const titleHit = scoreChunkForQuery('交付说明', terms, { title: '交付说明', text: '其他正文', updatedAt: '2026-12-27T00:00:00.000Z' }, now);
    const bodyHit = scoreChunkForQuery('交付说明', terms, { title: '其他标题', text: '交付说明正文内容', updatedAt: '2026-12-27T00:00:00.000Z' }, now);
    expect(titleHit).toBeGreaterThan(bodyHit);
    const recent = scoreChunkForQuery('交付', tokenizeSearchQuery('交付'), { title: '交付', text: '交付', updatedAt: '2026-12-27T00:00:00.000Z' }, now);
    const old = scoreChunkForQuery('交付', tokenizeSearchQuery('交付'), { title: '交付', text: '交付', updatedAt: '2025-12-27T00:00:00.000Z' }, now);
    expect(recent).toBeGreaterThan(old);
    expect(scoreChunkForQuery('不存在关键词', tokenizeSearchQuery('不存在关键词'), { title: 'x', text: 'y', updatedAt: now.toISOString() }, now)).toBe(0);
  });

  it('全工作台检索跨案件返回双侧来源，案件内检索严格限定本案并排除归档/删除', async () => {
    const f = await createFixture();
    try {
      const workspace = await f.retrieval.searchWorkspace('交付说明');
      const docHits = workspace.filter((item) => item.sourceType === 'document');
      expect(docHits.map((item) => item.caseId).sort()).toEqual([f.caseA.id, f.caseB.id].sort());
      expect(docHits.every((item) => item.title === '交付说明' && item.excerpt.length > 0)).toBe(true);

      const caseAOnly = await f.retrieval.searchCaseFiles(f.caseA.id, '交付说明');
      expect(caseAOnly.length).toBeGreaterThan(0);
      expect(caseAOnly.every((item) => item.caseId === f.caseA.id)).toBe(true);
      expect(caseAOnly.map((item) => item.excerpt).join('\n')).not.toContain('朱雀门');

      const otherCase = await f.retrieval.getMaterialContent('document', f.ids.docB, { caseId: f.caseA.id });
      expect(otherCase).toBeNull();
      const materialA = await f.retrieval.getMaterialContent('document', f.ids.docA, { caseId: f.caseA.id, maxChars: 200 });
      expect(materialA?.caseId).toBe(f.caseA.id);
      expect(materialA?.text.length).toBeLessThanOrEqual(200);
      expect(materialA?.text).toContain('玄武门');

      await f.db.transaction((tx) => tx.run('UPDATE documents SET archived_at = ? WHERE id = ?', ['2026-12-25T00:00:00.000Z', f.ids.docA]));
      await f.indexer.flushDirty();
      const afterArchive = await f.retrieval.searchCaseFiles(f.caseA.id, '玄武门');
      expect(afterArchive.some((item) => item.sourceId === f.ids.docA)).toBe(false);

      const overview = await f.retrieval.getCaseOverview(f.caseA.id);
      expect(overview?.text).toContain('甲案（虚构）');
      expect(overview?.text).toContain('甲案内部策略-只允许甲案');
      expect(await f.retrieval.getCaseOverview('ffffffff-ffff-4fff-8fff-ffffffffffff')).toBeNull();
    } finally {
      await f.db.close();
    }
  });

  it('任务与日程只返回未完成/有效记录，并可按案件过滤', async () => {
    const f = await createFixture();
    try {
      const workspaceTasks = await f.retrieval.listTasks();
      expect(workspaceTasks.map((item) => item.id)).toEqual(expect.arrayContaining([f.taskA.id, f.taskB.id, f.standalone.id]));
      const caseBTasks = await f.retrieval.listTasks({ caseId: f.caseB.id });
      expect(caseBTasks.map((item) => item.id)).toEqual([f.taskB.id]);

      const scheduleA = await f.retrieval.listSchedule({ caseId: f.caseA.id, from: '2026-12-27T00:00:00.000Z', to: '2026-12-31T23:59:59.999Z' });
      expect(scheduleA.some((item) => item.kind === 'event' && item.id === f.eventA.id)).toBe(true);
      expect(scheduleA.some((item) => item.kind === 'task' && item.id === f.taskA.id)).toBe(true);
      expect(scheduleA.some((item) => item.kind === 'hearing' && item.title.includes('甲案'))).toBe(true);
      expect(scheduleA.every((item) => item.caseId === f.caseA.id)).toBe(true);
      const scheduleWorkspace = await f.retrieval.listSchedule({ from: '2026-12-27T00:00:00.000Z', to: '2026-12-31T23:59:59.999Z' });
      expect(scheduleWorkspace.some((item) => item.id === f.eventB.id)).toBe(true);
    } finally {
      await f.db.close();
    }
  });
});

describe('ToolRegistry', () => {
  it('只注册 6 个本地只读工具，全部调用写只读审计且摘要不记录查询词或正文', async () => {
    const f = await createFixture();
    try {
      expect(f.tools.names()).toEqual(['search_workspace', 'search_case_files', 'get_case_overview', 'get_material_content', 'list_schedule', 'list_tasks']);
      expect(f.tools.getReadOnlyDescriptions().every((item) => item.kind === 'read')).toBe(true);
      const ctx = { scope: 'workspace' as const, caseId: null };
      const secretQuery = '玄武门';
      const results = [
        await f.tools.call('search_workspace', { query: secretQuery, limit: 4 }, ctx),
        await f.tools.call('search_case_files', { caseId: f.caseA.id, query: secretQuery }, ctx),
        await f.tools.call('get_case_overview', { caseId: f.caseA.id }, ctx),
        await f.tools.call('get_material_content', { sourceType: 'document', sourceId: f.ids.docA, caseId: f.caseA.id }, ctx),
        await f.tools.call('list_schedule', { from: '2026-12-27T00:00:00.000Z', to: '2026-12-31T23:59:59.999Z' }, ctx),
        await f.tools.call('list_tasks', { limit: 10 }, ctx)
      ];
      expect(results[0].candidates.some((item) => item.excerpt.includes(secretQuery))).toBe(true);
      const audits = await f.db.read((tx) => tx.select<Row>('SELECT * FROM assistant_tool_audit ORDER BY created_at ASC'));
      expect(audits).toHaveLength(6);
      expect(audits.every((row) => row.tool_kind === 'read' && row.status === 'completed')).toBe(true);
      for (const row of audits) {
        const serialized = JSON.stringify(row);
        expect(serialized).not.toContain(secretQuery);
        expect(serialized).not.toContain('《');
        expect(serialized).not.toContain('乙案内部正文');
      }
    } finally {
      await f.db.close();
    }
  });

  it('案件作用域拒绝跨案访问，未知工具与多余参数被拒绝', async () => {
    const f = await createFixture();
    try {
      const ctx = { scope: 'case' as const, caseId: f.caseA.id };
      await expect(f.tools.call('search_case_files', { caseId: f.caseB.id, query: '交付' }, ctx)).rejects.toMatchObject({ code: 'denied' });
      await expect(f.tools.call('get_case_overview', { caseId: f.caseB.id }, ctx)).rejects.toMatchObject({ code: 'denied' });
      await expect(f.tools.call('get_material_content', { sourceType: 'document', sourceId: f.ids.docB }, ctx)).rejects.toBeInstanceOf(ToolExecutionError);
      await expect(f.tools.call('list_tasks', { caseId: f.caseB.id }, ctx)).rejects.toMatchObject({ code: 'denied' });
      await expect(f.tools.call('list_schedule', { caseId: f.caseB.id }, ctx)).rejects.toMatchObject({ code: 'denied' });
      await expect(f.tools.call('search_workspace' as AssistantToolName, { query: 'x' }, ctx)).rejects.toMatchObject({ code: 'denied' });
      await expect(f.tools.call('search_case_files', { caseId: f.caseA.id, query: 'x', extra: true } as never, ctx)).rejects.toMatchObject({ code: 'validation' });

      const deniedAudits = await f.db.read((tx) => tx.select<Row>('SELECT * FROM assistant_tool_audit ORDER BY created_at ASC'));
      expect(deniedAudits.filter((row) => row.status === 'denied').length).toBeGreaterThanOrEqual(5);
      expect(deniedAudits.every((row) => row.status !== 'completed')).toBe(true);
      const tables = await f.db.read((tx) => tx.select<{ count: number }>("SELECT COUNT(*) AS count FROM documents WHERE case_id = ?", [f.caseB.id]));
      expect(tables[0].count).toBe(1);
    } finally {
      await f.db.close();
    }
  });
});