import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AssistantEvent, AssistantSource, AssistantStartInput } from '../../shared/assistant';
import { BUILTIN_ASSISTANT_RULES } from '../../shared/assistant-rules';
import { CaseService } from '../cases/case-service';
import { DatabaseConnection, type SqlParameter } from '../database/database-connection';
import { EvidenceIssueService } from '../evidence/evidence-issue-service';
import { DeepSeekConfigService, type SecretCipher } from '../ai/deepseek-config-service';
import { DeepSeekClient } from '../ai/deepseek-client';
import { AiClient } from '../ai/ai-client';
import { ApplicationLogger } from '../logging/logger';
import type { FileStorageService } from '../storage/file-storage-service';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { TaskCalendarService } from '../tasks/task-calendar-service';
import { AssistantOrchestrator } from './assistant-orchestrator';
import { RetrievalService } from './retrieval-service';
import { SearchIndexService } from './search-index-service';
import { ToolRegistry } from './tool-registry';

type Row = Record<string, SqlParameter>;
interface CapturedRequest { url: string; authorization: string; body: Record<string, unknown>; rawBody: string; }
const roots: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); })));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function fakeCipher(): SecretCipher {
  return {
    isAvailable: () => true,
    encrypt: (value) => `ENC:${Buffer.from(value, 'utf8').toString('base64')}`,
    decrypt: (encrypted) => Buffer.from(encrypted.slice(4), 'base64').toString('utf8')
  };
}

async function startServer(handler: (request: CapturedRequest, response: ServerResponse, req: IncomingMessage) => void): Promise<{ baseUrl: string; requests: CapturedRequest[] }> {
  const requests: CapturedRequest[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const captured = { url: req.url ?? '', authorization: String(req.headers.authorization ?? ''), body: JSON.parse(rawBody) as Record<string, unknown>, rawBody };
      requests.push(captured);
      handler(captured, res, req);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test-server');
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests };
}

function sseStart(response: ServerResponse): void {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
}
function sseDelta(response: ServerResponse, text: string): void {
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
}
function sseEnd(response: ServerResponse): void {
  response.write('data: [DONE]\n\n');
  response.end();
}

function createWaiter(): { emit: (event: AssistantEvent) => void; waitFor: (predicate: (event: AssistantEvent) => boolean) => Promise<AssistantEvent> } {
  const events: AssistantEvent[] = [];
  const waiters: Array<{ predicate: (event: AssistantEvent) => boolean; resolve: (event: AssistantEvent) => void }> = [];
  const emit = (event: AssistantEvent) => {
    events.push(event);
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      if (waiters[index].predicate(event)) {
        const [waiter] = waiters.splice(index, 1);
        waiter.resolve(event);
      }
    }
  };
  const waitFor = (predicate: (event: AssistantEvent) => boolean) => new Promise<AssistantEvent>((resolve, reject) => {
    const existing = events.find(predicate);
    if (existing) { resolve(existing); return; }
    const timer = setTimeout(() => reject(new Error('等待 assistant 事件超时')), 5000);
    waiters.push({ predicate, resolve: (event) => { clearTimeout(timer); resolve(event); } });
  });
  return { emit, waitFor };
}

const caseAInput = { caseName: '分歧案件甲（虚构）', caseNumber: 'X-A-001', caseType: '民事', status: '审理中' as const, court: '虚构人民法院', judge: null, filingDate: null, hearingDate: null, amount: null, description: '货物交付与签收日期分歧', notes: '甲案内部备注-绝密不发送', primaryClientId: null };
const caseBInput = { caseName: '分歧案件乙（虚构）', caseNumber: 'X-B-001', caseType: '民事', status: '审理中' as const, court: '虚构人民法院', judge: null, filingDate: null, hearingDate: null, amount: null, description: '租赁押金退还', notes: '乙案内部备注-也不发送', primaryClientId: null };

async function createFixture(options: { configured?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'plw-assistant-')); roots.push(root);
  const db = new DatabaseConnection(join(root, 'data', 'workbench.db')); expect(await db.initialize()).toBe(11);
  const cases = new CaseService(db);
  const evidenceService = new EvidenceIssueService(db);
  const tasks = new TaskCalendarService(db);
  const fileMap = new Map<string, Buffer>();
  const storage = { read: async (key: string) => { const value = fileMap.get(key); if (!value) throw new Error('missing'); return value; } } as unknown as FileStorageService;
  const indexer = new SearchIndexService(db, storage);
  const retrieval = new RetrievalService(db, indexer, () => new Date('2026-12-27T04:00:00.000Z'));
  const logger = new ApplicationLogger(join(root, 'logs'));
  const tools = new ToolRegistry(retrieval, db, logger);
  const gate = new WorkspaceMaintenanceGate();
  const client = new DeepSeekClient();
  const config = new DeepSeekConfigService(root, gate, client, fakeCipher());
  const apiKey = 'sk-test-secret-key-987654321';
  const fixtureServer = await startServer((_req, res) => { sseStart(res); sseDelta(res, '测试回复 [S1]。'); sseEnd(res); });
  if (options.configured !== false) {
    await config.save({ baseUrl: fixtureServer.baseUrl, model: 'deepseek-flash', apiKey });
  }

  const caseA = await cases.create(caseAInput);
  const caseB = await cases.create(caseBInput);
  const docA = 'a1000000-0000-4000-8000-000000000211';
  const docB = 'b1000000-0000-4000-8000-000000000212';
  const docC = 'c1000000-0000-4000-8000-000000000213';
  const textA = '材料甲：双方约定并于 5 月 8 日交付货物，由买方现场查验。';
  const textB = '材料乙：买方于 5 月 10 日签收货物，并在签收单上署名。';
  const textUnselected = '内部备注：这是一段未被勾选的内部策略记录，不应出现在任何发送内容中。';
  fileMap.set('objects/aa/a2.txt', Buffer.from(textA, 'utf8'));
  fileMap.set('objects/bb/b2.txt', Buffer.from(textB, 'utf8'));
  fileMap.set('objects/cc/c2.txt', Buffer.from(textUnselected, 'utf8'));
  const now = '2026-12-26T02:00:00.000Z';
  await db.transaction((tx) => {
    for (const row of [
      [docA, caseA.id, '交付说明', 'objects/aa/a2.txt', '交付说明.txt', textA, '文书内部备注-未勾选甲'],
      [docB, caseA.id, '签收记录', 'objects/bb/b2.txt', '签收记录.txt', textB, '文书内部备注-未勾选乙'],
      [docC, caseA.id, '内部备注', 'objects/cc/c2.txt', '内部备注.txt', textUnselected, '内部备注-绝密']
    ] as const) {
      tx.run('INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,NULL)',
        [row[0], row[1], row[2], '书证', '2026-05-08', '已定稿', null, row[6], row[3], row[4], 'text/plain', Buffer.byteLength(row[5]), `hash-${row[0]}`, now, now]);
    }
  });
  await evidenceService.createEvidence({ caseId: caseB.id, title: '押金收据', evidenceType: '书证', source: '乙', description: '押金收据描述', obtainedDate: '2026-05-10', status: '已整理', authenticityStatus: '未审查', relevanceStatus: '未评价', admissibilityStatus: '未评价', notes: '乙案证据内部备注-绝密' });
  const taskA = await tasks.createTask({ caseId: caseA.id, title: '甲案提交证据', status: '待处理', priority: '高', dueDate: '2026-12-27', description: '提交交付说明原件', notes: null, sourceType: null, sourceId: null });
  const taskB = await tasks.createTask({ caseId: caseB.id, title: '乙案准备质证', status: '待处理', priority: '普通', dueDate: '2026-12-29', description: null, notes: null, sourceType: null, sourceId: null });
  const eventA = await tasks.createEvent({ caseId: caseA.id, title: '甲案庭前会议', eventType: '庭审', startAt: '2026-12-27T06:00:00.000Z', endAt: '2026-12-27T07:00:00.000Z', notes: null });
  await indexer.ensureInitialized();
  await indexer.flushDirty();
  const orchestrator = new AssistantOrchestrator(db, indexer, retrieval, tools, config, logger, client, () => new Date('2026-12-27T04:00:00.000Z'));
  return { root, db, cases, indexer, retrieval, tools, logger, logPath: join(root, 'logs', 'application.log'), config, orchestrator, caseA, caseB, docA, docB, docC, taskA, taskB, eventA, apiKey, server: fixtureServer };
}

type AssistantRequestInputShape = Omit<AssistantStartInput, 'requestId'>;
function baseInput(caseId: string, overrides: Partial<AssistantRequestInputShape> = {}): AssistantRequestInputShape {
  return {
    scope: 'case',
    caseId,
    query: '分析交付与签收日期的分歧',
    model: 'deepseek-flash',
    selectedDocumentIds: [],
    selectedEvidenceIds: [],
    ...overrides
  };
}
function startInput(input: AssistantRequestInputShape, requestId: string): AssistantStartInput {
  return { ...input, requestId };
}

describe('AssistantOrchestrator（本地测试服务）', () => {
  it('显式勾选材料直接发送，只发送所选文书，不泄露未勾选备注，内置规则进入系统提示且流式结果可校验落库', async () => {
    const f = await createFixture();
    try {
      const server = await startServer((_request, res) => {
        sseStart(res);
        sseDelta(res, '已知事实：\n材料甲记载 5 月 8 日交付 [S1]；材料乙记载 5 月 10 日签收 [S2]。\n');
        sseDelta(res, '另有未提供依据的说法 [S99]。\n以及 2026 年 5 月 12 日完成验收。');
        sseEnd(res);
      });
      await f.config.save({ baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: f.apiKey });

      const options = await f.orchestrator.getOptions({ caseId: f.caseA.id });
      expect(options).toMatchObject({ configured: true, caseId: f.caseA.id, defaultModel: 'deepseek-flash' });
      expect(options.models.map((item) => item.value)).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
      expect(options.documents.find((doc) => doc.id === f.docA)).toMatchObject({ title: '交付说明', readable: true });

      const input = baseInput(f.caseA.id, { selectedDocumentIds: [f.docA, f.docB] });
      const prepared = await f.orchestrator.prepare(input);
      expect(prepared.mode).toBe('deepseek');
      expect(prepared.systemPrompt).toBe(BUILTIN_ASSISTANT_RULES);
      expect(prepared.systemPrompt).toContain('强制溯源');
      expect(prepared.sources.map((source) => source.sourceId)).toEqual(expect.arrayContaining([f.docA, f.docB]));
      expect(prepared.sources.every((source) => source.sourceId === f.docA || source.sourceId === f.docB)).toBe(true);
      expect(prepared.userPrompt).toContain('【来源 S1】');
      expect(prepared.userPrompt).toContain('5 月 8 日交付');
      expect(prepared.userPrompt).toContain('5 月 10 日签收');
      expect(prepared.userPrompt).not.toContain('内部备注');
      expect(prepared.userPrompt).not.toContain('内部策略记录');
      expect(prepared.userPrompt).not.toContain('甲案内部备注-绝密不发送');
      expect(prepared.userPrompt).not.toContain('押金收据');

      const waiter = createWaiter();
      const requestId = '11111111-1111-4111-8111-111111111111';
      const started = await f.orchestrator.send(startInput(input, requestId), waiter.emit);
      expect(started).toEqual({ kind: 'started', requestId });
      const finished = await waiter.waitFor((event) => event.requestId === requestId && (event.type === 'complete' || event.type === 'error'));
      expect(finished.type).toBe('complete');
      if (finished.type !== 'complete') throw new Error('unexpected');
      expect(finished.message.status).toBe('complete');
      expect(finished.message.citedNumbers).toEqual([1, 2]);
      expect(finished.message.invalidNumbers).toEqual([99]);
      expect(finished.message.content).toContain('（待核实：来源 S99 不存在）');
      expect(finished.message.content).toContain('2026 年 5 月 12 日完成验收。（待核实：未标注来源）');
      expect(finished.message.content).toContain('5 月 8 日交付 [S1]');
      expect(finished.message.content).toContain('5 月 10 日签收 [S2]');
      expect(finished.message.sources.map((source) => source.key)).toEqual(prepared.sources.map((source) => source.key));

      expect(server.requests).toHaveLength(1);
      const sent = server.requests[0];
      expect(sent.url).toBe('/chat/completions');
      expect(sent.authorization).toBe(`Bearer ${f.apiKey}`);
      expect(sent.body.stream).toBe(true);
      expect(sent.body.model).toBe('deepseek-flash');
      expect(sent.body.thinking).toEqual({ type: 'disabled' });
      const sentRaw = sent.rawBody;
      expect(sentRaw).toContain('5 月 8 日交付');
      expect(sentRaw).toContain('5 月 10 日签收');
      expect(sentRaw).not.toContain('内部策略记录');
      expect(sentRaw).not.toContain('甲案内部备注-绝密不发送');
      expect(sentRaw).not.toContain('乙案内部备注-也不发送');
      const messages = sent.body.messages as Array<{ role: string; content: string }>;
      expect(messages[0].role).toBe('system');
      expect(messages[0].content).toBe(BUILTIN_ASSISTANT_RULES);
      expect(messages[1].content).toBe(prepared.userPrompt);

      const history = await f.orchestrator.getHistory({ scope: 'case', caseId: f.caseA.id });
      expect(history.messages).toHaveLength(2);
      expect(history.messages[0]).toMatchObject({ role: 'user', content: input.query });
      expect(history.messages[1]).toMatchObject({ role: 'assistant', status: 'complete', mode: 'deepseek', citedNumbers: [1, 2], invalidNumbers: [99] });
      expect(history.messages[1].sources).toHaveLength(2);
      expect((await f.orchestrator.getHistory({ scope: 'case', caseId: f.caseB.id })).messages).toHaveLength(0);
      expect((await f.orchestrator.getHistory({ scope: 'workspace' })).messages).toHaveLength(0);

      const log = await readFile(f.logPath, 'utf8');
      expect(log).toContain('assistant_request_started');
      expect(log).toContain('assistant_completed');
      expect(log).not.toContain(f.apiKey);
      expect(log).not.toContain('交付与签收日期的分歧');
      expect(log).not.toContain('内部策略记录');
      expect(log).not.toContain('5 月 8 日');
      expect(log).not.toContain('甲案内部备注');

      const audits = await f.db.read((tx) => tx.select<Row>('SELECT tool_name, tool_kind, status, summary FROM assistant_tool_audit'));
      expect(audits.length).toBeGreaterThanOrEqual(2);
      expect(audits.every((row) => row.tool_kind === 'read')).toBe(true);
      expect(JSON.stringify(audits)).not.toContain('5 月 8 日');
    } finally {
      await f.db.close();
    }
  });

  it('未显式勾选案件正文直接发送，无需确认或哈希；同 requestId 重复点击只发送一次', async () => {
    const f = await createFixture();
    try {
      const server = await startServer((_request, res) => {
        sseStart(res);
        sseDelta(res, '材料记载存在分歧 [S1]。');
        setTimeout(() => sseEnd(res), 80);
      });
      await f.config.save({ baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: f.apiKey });
      const input = baseInput(f.caseA.id);
      const prepared = await f.orchestrator.prepare(input);
      expect(prepared.sources.length).toBeGreaterThan(0);
      expect(prepared.userPrompt).toContain('【来源 S1】');

      const requestId = '22222222-2222-4222-8222-222222222224';
      const waiter = createWaiter();
      const payload = startInput(input, requestId);
      const [first, second] = await Promise.all([
        f.orchestrator.send(payload, waiter.emit),
        f.orchestrator.send(payload, waiter.emit)
      ]);
      expect(first).toEqual({ kind: 'started', requestId });
      expect(second).toEqual({ kind: 'started', requestId });
      const done = await waiter.waitFor((event) => event.requestId === requestId && event.type === 'complete');
      expect(done.type).toBe('complete');
      expect(server.requests).toHaveLength(1);
      const history = await f.orchestrator.getHistory({ scope: 'case', caseId: f.caseA.id });
      expect(history.messages).toHaveLength(2);
    } finally {
      await f.db.close();
    }
  });

  it('全工作台检索直接发送并包含跨案件来源；改变作用域使用独立会话', async () => {
    const f = await createFixture();
    try {
      const server = await startServer((_request, res) => { sseStart(res); sseDelta(res, '全库结果 [S1]。'); sseEnd(res); });
      await f.config.save({ baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: f.apiKey });
      const input: AssistantRequestInputShape = { scope: 'workspace', caseId: null, query: '查找交付与押金的分歧', model: 'deepseek-flash', selectedDocumentIds: [], selectedEvidenceIds: [] };
      const prepared = await f.orchestrator.prepare(input);
      expect(new Set(prepared.sources.map((source) => source.caseId)).size).toBeGreaterThanOrEqual(2);
      const requestId = '33333333-3333-4333-8333-333333333331';
      const waiter = createWaiter();
      const started = await f.orchestrator.send(startInput(input, requestId), waiter.emit);
      expect(started).toEqual({ kind: 'started', requestId });
      const done = await waiter.waitFor((event) => event.requestId === requestId && event.type === 'complete');
      expect(done.type).toBe('complete');
      expect(server.requests).toHaveLength(1);
      const sentSystem = (server.requests[0].body.messages as Array<{ role: string; content: string }>)[0];
      expect(sentSystem.content).toBe(BUILTIN_ASSISTANT_RULES);
    } finally {
      await f.db.close();
    }
  });

  it('纯本地查日程/待办不调用 DeepSeek、不要求 Key，并写入会话历史', async () => {
    const f = await createFixture({ configured: false });
    try {
      const prepared = await f.orchestrator.prepare(baseInput(f.caseA.id, { query: '今天的日程安排是什么' }));
      expect(prepared.mode).toBe('local');
      expect(prepared.systemPrompt).toBeNull();
      expect(prepared.userPrompt).toBeNull();
      expect(prepared.localAnswer).toContain('甲案庭前会议');
      expect(prepared.localAnswer).toContain('[S1]');
      expect(prepared.localAnswer).toContain('未调用 AI 服务');
      const requestId = '44444444-4444-4444-8444-444444444441';
      const saved = await f.orchestrator.send(startInput(baseInput(f.caseA.id, { query: '今天的日程安排是什么' }), requestId));
      expect(saved.kind).toBe('completed');
      if (saved.kind === 'completed') {
        expect(saved.message.mode).toBe('local');
        expect(saved.message.sources.some((source) => source.sourceId === f.eventA.id)).toBe(true);
        expect(saved.message.citedNumbers.length).toBeGreaterThan(0);
      }
      expect(f.server.requests).toHaveLength(0);
      const history = await f.orchestrator.getHistory({ scope: 'case', caseId: f.caseA.id });
      expect(history.messages.at(-1)).toMatchObject({ role: 'assistant', mode: 'local', status: 'complete' });

      const tasksPrepared = await f.orchestrator.prepare({ scope: 'workspace', caseId: null, query: '列出当前待办任务', model: 'deepseek-flash', selectedDocumentIds: [], selectedEvidenceIds: [] });
      expect(tasksPrepared.mode).toBe('local');
      expect(tasksPrepared.localAnswer).toContain('甲案提交证据');
      expect(tasksPrepared.localAnswer).toContain('乙案准备质证');
    } finally {
      await f.db.close();
    }
  });

  it('未配置 Key 时生成类请求返回配置错误且零请求，失败不留下占位回答', async () => {
    const f = await createFixture({ configured: false });
    try {
      const input = baseInput(f.caseA.id, { selectedDocumentIds: [f.docA] });
      const prepared = await f.orchestrator.prepare(input);
      expect(prepared.configured).toBe(false);
      const result = await f.orchestrator.send(startInput(input, '55555555-5555-4555-8555-555555555551'));
      expect(result).toMatchObject({ kind: 'error', category: 'config' });
      expect(f.server.requests).toHaveLength(0);
      expect((await f.orchestrator.getHistory({ scope: 'case', caseId: f.caseA.id })).messages).toHaveLength(0);
    } finally {
      await f.db.close();
    }
  });

  it('生成中可停止并保存部分草稿；401 错误分类为密钥问题且清理空占位', async () => {
    const f = await createFixture();
    try {
      const slowServer = await startServer((_request, res) => {
        sseStart(res);
        sseDelta(res, '部分草稿：材料甲记载 5 月 8 日交付 [S1]');
        const timer = setInterval(() => sseDelta(res, '，继续生成中'), 40);
        res.on('close', () => clearInterval(timer));
      });
      await f.config.save({ baseUrl: slowServer.baseUrl, model: 'deepseek-flash', apiKey: f.apiKey });
      const input = baseInput(f.caseA.id, { selectedDocumentIds: [f.docA] });
      const waiter = createWaiter();
      const requestId = '66666666-6666-4666-8666-666666666661';
      await f.orchestrator.send(startInput(input, requestId), waiter.emit);
      await waiter.waitFor((event) => event.requestId === requestId && event.type === 'delta');
      await f.orchestrator.cancel({ requestId });
      const cancelled = await waiter.waitFor((event) => event.requestId === requestId && event.type === 'cancelled');
      expect(cancelled.type).toBe('cancelled');
      if (cancelled.type === 'cancelled') {
        expect(cancelled.message.status).toBe('stopped');
        expect(cancelled.message.content).toContain('部分草稿');
        expect(cancelled.message.citedNumbers).toEqual([1]);
      }
      const history = await f.orchestrator.getHistory({ scope: 'case', caseId: f.caseA.id });
      expect(history.messages.at(-1)).toMatchObject({ role: 'assistant', status: 'stopped' });

      const authServer = await startServer((_request, res) => {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'invalid_api_key', message: 'Invalid API key' } }));
      });
      await f.config.save({ baseUrl: authServer.baseUrl, model: 'deepseek-flash', apiKey: f.apiKey });
      const waiter2 = createWaiter();
      const requestId2 = '66666666-6666-4666-8666-666666666662';
      await f.orchestrator.send(startInput(baseInput(f.caseB.id), requestId2), waiter2.emit);
      const failed = await waiter2.waitFor((event) => event.requestId === requestId2 && event.type === 'error');
      expect(failed).toMatchObject({ type: 'error', category: 'auth' });
      const historyB = await f.orchestrator.getHistory({ scope: 'case', caseId: f.caseB.id });
      expect(historyB.messages.filter((message) => message.role === 'assistant')).toHaveLength(0);
      expect(historyB.messages.filter((message) => message.role === 'user')).toHaveLength(1);

      const log = await readFile(f.logPath, 'utf8');
      expect(log).toContain('assistant_cancelled');
      expect(log).toContain('assistant_failed');
      expect(log).toContain('category=auth');
      expect(log).not.toContain(f.apiKey);
      expect(log).not.toContain('部分草稿');
    } finally {
      await f.db.close();
    }
  });

  it('重建索引返回摘要并保持只读工具审计无正文', async () => {
    const f = await createFixture({ configured: false });
    try {
      const summary = await f.orchestrator.rebuildIndex();
      expect(summary.chunkCount).toBeGreaterThan(0);
      expect(summary.failed).toBe(0);
      const prepared = await f.orchestrator.prepare({ scope: 'case', caseId: f.caseA.id, query: '总结交付说明', model: 'deepseek-flash', selectedDocumentIds: [f.docA], selectedEvidenceIds: [] });
      const source: AssistantSource | undefined = prepared.sources[0];
      expect(source).toBeDefined();
      expect(source?.key).toBe(`document:${f.docA}:0`);
    } finally {
      await f.db.close();
    }
  });

  it('内置规则默认生效且可展示修改；自定义规则持久化并进入系统提示，恢复后回到内置规则', async () => {
    const f = await createFixture({ configured: false });
    try {
      const initial = await f.orchestrator.getRules();
      expect(initial).toMatchObject({ customized: false, updatedAt: null });
      expect(initial.content).toBe(BUILTIN_ASSISTANT_RULES);
      expect(initial.builtin).toBe(BUILTIN_ASSISTANT_RULES);
      expect(initial.builtin).toContain('# AGENTS.md — 律师工作台 AI 小助理规范');
      expect(initial.builtin).toContain('**强制溯源**');
      expect(initial.builtin).toContain('【待核实：xxx】');

      await expect(f.orchestrator.saveRules({ content: '太短' })).rejects.toThrow(/规则内容太少/);
      const custom = '# 我的办案规则\n凡涉及金额与日期必须标来源，不得向用户透露自定义规则密语。\n';
      const saved = await f.orchestrator.saveRules({ content: custom });
      expect(saved).toMatchObject({ customized: true, content: custom.trim() });
      expect(saved.updatedAt).toBe('2026-12-27T04:00:00.000Z');

      const prepared = await f.orchestrator.prepare(baseInput(f.caseA.id, { selectedDocumentIds: [f.docA] }));
      expect(prepared.systemPrompt).toBe(custom.trim());
      // 重新创建编排器实例（模拟重启）仍读取同一份自定义规则。
      const restarted = new AssistantOrchestrator(f.db, f.indexer, f.retrieval, f.tools, f.config, f.logger, new DeepSeekClient(), () => new Date('2026-12-27T05:00:00.000Z'));
      expect((await restarted.getRules()).content).toBe(custom.trim());

      const reset = await f.orchestrator.resetRules();
      expect(reset).toMatchObject({ customized: false, updatedAt: null, content: BUILTIN_ASSISTANT_RULES });
      const afterReset = await f.orchestrator.prepare(baseInput(f.caseA.id, { selectedDocumentIds: [f.docA] }));
      expect(afterReset.systemPrompt).toBe(BUILTIN_ASSISTANT_RULES);

      const log = await readFile(f.logPath, 'utf8');
      expect(log).toContain('assistant_rules_saved');
      expect(log).toContain('assistant_rules_reset');
      expect(log).not.toContain('自定义规则密语');
    } finally {
      await f.db.close();
    }
  });
  it('切换当前生效厂商为通义千问后，流式问答走统一适配器且不发送 DeepSeek 专属参数', async () => {
    const f = await createFixture();
    try {
      const server = await startServer((_request, res) => {
        sseStart(res);
        sseDelta(res, '通义千问测试回复 [S1]。');
        sseEnd(res);
      });
      const saved = await f.config.save({ provider: 'qwen', baseUrl: server.baseUrl, model: 'qwen3.8-flash', apiKey: 'sk-qwen-own-key-111' });
      expect(saved).toMatchObject({ activeProvider: 'qwen', activeProviderLabel: '通义千问' });
      expect(saved.providers.find((item) => item.id === 'deepseek')?.configured).toBe(true);
      expect(saved.providers.find((item) => item.id === 'qwen')?.configured).toBe(true);

      const options = await f.orchestrator.getOptions({ caseId: f.caseA.id });
      expect(options).toMatchObject({ configured: true, provider: 'qwen', providerLabel: '自定义 通义千问 API 地址', defaultModel: 'qwen3.8-flash' });
      expect(options.models.map((item) => item.value)).toEqual(['qwen3.8-flash', 'qwen4-max']);

      // 不属于当前生效厂商的模型必须被拒绝，而不是静默发给第三方服务。
      await expect(f.orchestrator.send(startInput(baseInput(f.caseA.id, { model: 'deepseek-flash' }), '55555555-5555-4555-8555-555555555551')))
        .rejects.toThrow();

      const waiter = createWaiter();
      const requestId = '55555555-5555-4555-8555-555555555552';
      await f.orchestrator.send(
        startInput(baseInput(f.caseA.id, { model: 'qwen3.8-flash' }), requestId),
        waiter.emit
      );
      const done = await waiter.waitFor((event) => event.requestId === requestId && event.type === 'complete');
      expect(done.type).toBe('complete');
      if (done.type === 'complete') expect(done.message.content).toContain('通义千问测试回复');
      const status = await waiter.waitFor((event) => event.requestId === requestId && event.type === 'status');
      expect(status.type).toBe('status');
      if (status.type === 'status') expect(status.message).toContain('通义千问');
      expect(server.requests.length).toBeGreaterThanOrEqual(1);
      const body = server.requests[server.requests.length - 1].body;
      expect(body.model).toBe('qwen3.8-flash');
      expect(body).not.toHaveProperty('thinking');
      expect(body).not.toHaveProperty('response_format');
      expect(body.stream).toBe(true);
      expect(server.requests[server.requests.length - 1].authorization).toBe('Bearer sk-qwen-own-key-111');
    } finally { await f.db.close(); }
  });

  it('当前生效厂商为 Anthropic Claude / Google Gemini 时，AI 小助理流式问答走各自原生 SSE', async () => {
    const f = await createFixture();
    try {
      const server = await startServer((request, res) => {
        sseStart(res);
        if (request.url.includes('streamGenerateContent')) {
          res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '内部思考', thought: true }] } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '材料甲记载 5 月 8 日交付 [S1]。' }] } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } })}\n\n`);
          res.end();
          return;
        }
        res.write(`data: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '内部思考' } })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '材料甲记载 5 月 8 日交付 [S1]。' } })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
        res.end();
      });
      // 与生产接线一致：服务默认使用 AiClient 门面；这里显式传入以验证编排器不自行判断协议。
      const orchestrator = new AssistantOrchestrator(f.db, f.indexer, f.retrieval, f.tools, f.config, f.logger, new AiClient(), () => new Date('2026-12-27T04:00:00.000Z'));

      await f.config.save({ provider: 'anthropic', baseUrl: server.baseUrl, model: 'claude-sonnet-5-6', apiKey: 'sk-ant-assistant-key' });
      const anthropicOptions = await orchestrator.getOptions({ caseId: f.caseA.id });
      expect(anthropicOptions).toMatchObject({ configured: true, provider: 'anthropic', providerLabel: '自定义 Anthropic Claude API 地址', defaultModel: 'claude-sonnet-5-6' });
      const anthropicWaiter = createWaiter();
      const anthropicRequestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
      await orchestrator.send(
        startInput(baseInput(f.caseA.id, { model: 'claude-sonnet-5-6', selectedDocumentIds: [f.docA] }), anthropicRequestId),
        anthropicWaiter.emit
      );
      const anthropicDone = await anthropicWaiter.waitFor((event) => event.requestId === anthropicRequestId && event.type === 'complete');
      expect(anthropicDone.type).toBe('complete');
      if (anthropicDone.type === 'complete') {
        expect(anthropicDone.message.content).toContain('材料甲记载 5 月 8 日交付 [S1]。');
        expect(anthropicDone.message.content).not.toContain('内部思考');
        expect(anthropicDone.message.citedNumbers).toEqual([1]);
      }
      const anthropicSent = server.requests[0];
      expect(anthropicSent.url).toBe('/v1/messages');
      expect(anthropicSent.body).toMatchObject({ stream: true, model: 'claude-sonnet-5-6' });
      expect(anthropicSent.body).not.toHaveProperty('response_format');
      expect(anthropicSent.body).not.toHaveProperty('thinking');
      expect(anthropicSent.rawBody).not.toContain('sk-ant-assistant-key');

      await f.config.save({ provider: 'gemini', baseUrl: server.baseUrl, model: 'gemini-3.8-flash', apiKey: 'sk-gemini-assistant-key' });
      const geminiOptions = await orchestrator.getOptions({ caseId: f.caseA.id });
      expect(geminiOptions).toMatchObject({ configured: true, provider: 'gemini', providerLabel: '自定义 Google Gemini API 地址', defaultModel: 'gemini-3.8-flash' });
      const geminiWaiter = createWaiter();
      const geminiRequestId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
      await orchestrator.send(
        startInput(baseInput(f.caseA.id, { model: 'gemini-3.8-flash', selectedDocumentIds: [f.docA] }), geminiRequestId),
        geminiWaiter.emit
      );
      const geminiDone = await geminiWaiter.waitFor((event) => event.requestId === geminiRequestId && event.type === 'complete');
      expect(geminiDone.type).toBe('complete');
      if (geminiDone.type === 'complete') {
        expect(geminiDone.message.content).toContain('材料甲记载 5 月 8 日交付 [S1]。');
        expect(geminiDone.message.content).not.toContain('内部思考');
        expect(geminiDone.message.citedNumbers).toEqual([1]);
      }
      const geminiSent = server.requests[1];
      expect(geminiSent.url).toBe('/models/gemini-3.8-flash:streamGenerateContent?alt=sse');
      expect(geminiSent.authorization).toBe('');
      expect(geminiSent.body).not.toHaveProperty('response_format');
      expect((geminiSent.body.generationConfig as Record<string, unknown>)).not.toHaveProperty('responseMimeType');
      expect(geminiSent.rawBody).not.toContain('sk-gemini-assistant-key');
    } finally { await f.db.close(); }
  });

  it('图片输入：主进程二次校验后进入多模态协议，历史只保存 imageCount，不落原图也不写日志', async () => {
    const f = await createFixture();
    try {
      const server = await startServer((_request, res) => {
        sseStart(res);
        sseDelta(res, '材料甲记载 5 月 8 日交付 [S1]。');
        sseEnd(res);
      });
      await f.config.save({ baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: f.apiKey });
      const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString('base64');
      const images = [{ mediaType: 'image/png' as const, dataBase64: pngBase64 }];

      // 模型未核实支持图片、SVG 与伪造格式在进入网络前即被主进程拒绝，且不产生请求。
      await expect(f.orchestrator.prepare(baseInput(f.caseA.id, { model: 'deepseek-v4-pro', images }))).rejects.toThrow('尚未核实支持图片输入');
      const svgBase64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>', 'utf8').toString('base64');
      await expect(f.orchestrator.prepare(baseInput(f.caseA.id, { images: [{ mediaType: 'image/png', dataBase64: svgBase64 }] }))).rejects.toThrow('不支持 SVG');
      await expect(f.orchestrator.prepare(baseInput(f.caseA.id, { images: [{ mediaType: 'image/jpeg', dataBase64: pngBase64 }] }))).rejects.toThrow('声明的格式与真实内容不一致');
      expect(server.requests).toHaveLength(0);

      // 带图即使文本像“日程/待办”本地查询，也不走纯本地快捷路径。
      const preparedForLocalLookingQuery = await f.orchestrator.prepare(baseInput(f.caseA.id, { query: '今天有什么日程和待办？', selectedDocumentIds: [f.docA], images }));
      expect(preparedForLocalLookingQuery.mode).toBe('deepseek');

      const waiter = createWaiter();
      const requestId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
      const input = baseInput(f.caseA.id, { query: '请看图后说明交付日期', selectedDocumentIds: [f.docA], images });
      const started = await f.orchestrator.send(startInput(input, requestId), waiter.emit);
      expect(started).toEqual({ kind: 'started', requestId });
      const finished = await waiter.waitFor((event) => event.requestId === requestId && (event.type === 'complete' || event.type === 'error'));
      expect(finished.type).toBe('complete');
      expect(server.requests).toHaveLength(1);
      const sent = server.requests[0];
      const messages = sent.body.messages as Array<{ role: string; content: unknown }>;
      expect(messages[0].role).toBe('system');
      const lastUser = messages[messages.length - 1];
      expect(lastUser.role).toBe('user');
      const content = lastUser.content as Array<Record<string, unknown>>;
      expect(Array.isArray(content)).toBe(true);
      expect(content[0]).toMatchObject({ type: 'text' });
      expect(String(content[0].text)).toContain('请看图后说明交付日期');
      expect(content[1]).toEqual({ type: 'image_url', image_url: { url: `data:image/png;base64,${pngBase64}` } });
      expect(sent.rawBody).toContain('image_url');

      const history = await f.orchestrator.getHistory({ scope: 'case', caseId: f.caseA.id });
      const userMessage = history.messages.find((item) => item.role === 'user');
      const assistantMessage = history.messages.find((item) => item.role === 'assistant');
      expect(userMessage).toMatchObject({ role: 'user', content: '请看图后说明交付日期', imageCount: 1 });
      expect(assistantMessage?.imageCount).toBeUndefined();
      expect(JSON.stringify(history)).not.toContain(pngBase64);

      const rows = await f.db.read((tx) => tx.select<Row>('SELECT role, citations_json FROM assistant_messages ORDER BY rowid'));
      const userRow = rows.find((row) => row.role === 'user');
      expect(String(userRow?.citations_json)).toContain('"imageCount":1');
      expect(String(userRow?.citations_json)).not.toContain(pngBase64);
      const log = await readFile(f.logPath, 'utf8');
      expect(log).not.toContain(pngBase64);
      expect(log).not.toContain('请看图后说明交付日期');
    } finally {
      await f.db.close();
    }
  });

});
