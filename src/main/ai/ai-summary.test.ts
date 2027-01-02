import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaseService } from '../cases/case-service';
import { DatabaseConnection } from '../database/database-connection';
import { DocumentService } from '../documents/document-service';
import { EvidenceIssueService } from '../evidence/evidence-issue-service';
import { ApplicationLogger } from '../logging/logger';
import type { FileStorageService } from '../storage/file-storage-service';
import type { WorkspaceMutationCoordinator } from '../storage/workspace-mutation-coordinator';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { CaseSummaryService, parseSummaryResponse } from './case-summary-service';
import { DeepSeekConfigService, type SecretCipher } from './deepseek-config-service';
import { CONNECTION_TEST_PROMPT, DeepSeekClient } from './deepseek-client';

const roots: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); })));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface CapturedRequest { url: string; authorization: string; body: Record<string, unknown>; rawBody: string; }

async function startServer(handler: (request: CapturedRequest, response: ServerResponse) => void): Promise<{ baseUrl: string; requests: CapturedRequest[] }> {
  const requests: CapturedRequest[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const captured = { url: req.url ?? '', authorization: String(req.headers.authorization ?? ''), body: JSON.parse(rawBody) as Record<string, unknown>, rawBody };
      requests.push(captured);
      handler(captured, res);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test-server-address');
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests };
}

function fakeCipher(available = true): SecretCipher {
  return {
    isAvailable: () => available,
    encrypt: (value) => `ENC:${Buffer.from(value, 'utf8').toString('base64')}`,
    decrypt: (encrypted) => { if (!encrypted.startsWith('ENC:')) throw new Error('bad-cipher'); return Buffer.from(encrypted.slice(4), 'base64').toString('utf8'); }
  };
}

const summaryJson = JSON.stringify({
  knownFacts: [
    { text: '材料甲记载 2026 年 5 月 8 日交付。', sources: [3] },
    { text: '材料乙记载 2026 年 5 月 10 日签收。', sources: [4] },
    { text: '无来源的猜测事实。', sources: [] },
    { text: '引用未发送编号的伪造事实。', sources: [99] }
  ],
  conflicts: [{
    topic: '交付与签收日期存在分歧',
    positions: [
      { text: '5 月 8 日交付（材料甲）', sources: [3] },
      { text: '5 月 10 日签收（材料乙）', sources: [4] }
    ]
  }],
  keyDates: [
    { date: '2026-05-08', text: '材料甲记载的交付日期', sources: [3] },
    { date: '2026-05-10', text: '材料乙记载的签收日期', sources: [4] },
    { date: '2026-05-11', text: '无来源支撑的日期', sources: [] }
  ],
  unverified: [{ text: '付款凭证是否提交，材料未交代。', sources: [] }],
  legalBasis: ['AI 推理提示：可结合合同条款审查交付与签收的法律效果，需人工核实。']
});

function chatResponse(content: string): string {
  return JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }], usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 } });
}

const caseInput = { caseName: '分歧案件（虚构）', caseNumber: '虚构-2026-001', caseType: '民事', status: '审理中' as const, court: '虚构人民法院', judge: null, filingDate: null, hearingDate: '2026-06-01', amount: null, description: '房屋买卖纠纷，材料对交付与签收日期记载不一致。', notes: '内部绝密策略-未勾选不得发送', primaryClientId: null };

async function createSummaryFixture(baseUrl: string) {
  const root = await mkdtemp(join(tmpdir(), 'plw-ai-')); roots.push(root);
  const db = new DatabaseConnection(join(root, 'data', 'workbench.db')); expect(await db.initialize()).toBe(11);
  const cases = new CaseService(db);
  const caseRecord = await cases.create(caseInput);
  const docAFile = join(root, 'doc-a.txt'); const docBFile = join(root, 'doc-b.txt');
  const docAText = '材料甲：双方约定并于 5 月 8 日交付货物，由买方现场查看。'; const docBText = '材料乙：买方于 5 月 10 日签收货物，并在签收单上署名。';
  await writeFile(docAFile, docAText, 'utf8'); await writeFile(docBFile, docBText, 'utf8');
  const now = '2026-12-27T05:00:00.000Z';
  const docA = 'a1000000-0000-4000-8000-000000000201'; const docB = 'b1000000-0000-4000-8000-000000000202';
  await db.transaction((tx) => {
    for (const [id, title, key, fileName, size] of [
      [docA, '交付说明', 'objects/aa/a1', '交付说明.txt', Buffer.byteLength(docAText)],
      [docB, '签收记录', 'objects/bb/b1', '签收记录.txt', Buffer.byteLength(docBText)]
    ] as const) {
      tx.run('INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)',
        [id, caseRecord.id, title, '书证', '2026-05-08', '已定稿', null, '文书内部备注-永不发送', key, fileName, 'text/plain', size, 'abc', null, now, now]);
    }
  });
  const fileMap = new Map<string, string>([['objects/aa/a1', docAFile], ['objects/bb/b1', docBFile]]);
  const files = { read: async (key: string) => readFile(fileMap.get(key) ?? join(root, 'missing')) } as unknown as FileStorageService;
  const documents = new DocumentService(db, files, {} as unknown as WorkspaceMutationCoordinator);
  const evidenceService = new EvidenceIssueService(db);
  const evidence = await evidenceService.createEvidence({
    caseId: caseRecord.id, title: '转账回单（虚构）', evidenceType: '书证', source: '虚构银行', description: '回单显示 5 月 10 日有一笔转账。', obtainedDate: '2026-05-10', status: '待整理',
    authenticityStatus: '未审查', relevanceStatus: '未评价', admissibilityStatus: '未评价', notes: '证据内部备注-绝不发送'
  });
  const gate = new WorkspaceMaintenanceGate();
  const config = new DeepSeekConfigService(root, gate, new DeepSeekClient(), fakeCipher());
  const apiKey = 'sk-test-valid-key-1234567890';
  await config.save({ baseUrl, model: 'deepseek-flash', apiKey });
  const logger = new ApplicationLogger(join(root, 'logs'));
  const service = new CaseSummaryService(config, cases, documents, evidenceService, undefined, undefined, logger);
  return { root, db, caseRecord, docA, docB, evidence, config, service, logger, logPath: join(root, 'logs', 'application.log'), apiKey, docAText, docBText };
}

describe('DeepSeek 案件摘要闭环（本地测试服务）', () => {
  it('仅发送勾选材料，并列保留两个日期，来源编号只指向本次发送材料且日志脱敏', async () => {
    const summaryReply = summaryJson;
    const server = await startServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(chatResponse(summaryReply));
    });
    const fixture = await createSummaryFixture(server.baseUrl);
    try {
      const options = await fixture.service.getOptions({ caseId: fixture.caseRecord.id });
      expect(options.configured).toBe(true);
      expect(options.defaultModel).toBe('deepseek-flash');
      expect(options.fields.find((field) => field.key === 'notes')).toMatchObject({ selectable: true, defaultSelected: false });
      expect(options.documents.map((doc) => doc.readable)).toEqual([true, true]);
      expect(options.evidence[0].description).toContain('5 月 10 日有一笔转账');

      const selection = { caseId: fixture.caseRecord.id, model: 'deepseek-flash' as const, fields: ['caseName', 'description'] as const, documentIds: [fixture.docA, fixture.docB], evidenceIds: [fixture.evidence.id] };
      const prepared = await fixture.service.prepareSummary({ ...selection, fields: [...selection.fields] });
      const preview = prepared.preview;
      expect(preview).not.toBeNull();
      if (!preview) throw new Error('missing-preview');
      expect(server.requests).toHaveLength(0); // 预览与取消之前零外部请求。
      expect(preview.endpoint).toBe(`${server.baseUrl}/chat/completions`);
      expect(preview.providerLabel).toBe('自定义 DeepSeek API 地址');
      expect(preview.sources.map((source) => [source.number, source.kind, source.label])).toEqual([
        [1, 'field', '案件名称'], [2, 'field', '案件描述'], [3, 'document', '文书《交付说明》'], [4, 'document', '文书《签收记录》'], [5, 'evidence', '证据《转账回单（虚构）》']
      ]);
      const prompt = preview.userPrompt;
      expect(prompt).toContain(fixture.docAText); expect(prompt).toContain(fixture.docBText);
      expect(prompt).toContain('【来源 1】'); expect(prompt).toContain('【来源 5】');
      expect(prompt).not.toContain(caseInput.notes);
      expect(prompt).not.toContain('文书内部备注-永不发送');
      expect(prompt).not.toContain('证据内部备注-绝不发送');

      const generated = await fixture.service.generateSummary({ ...selection, fields: [...selection.fields], contentHash: preview.contentHash, requestId: '11111111-1111-4111-8111-111111111111' });
      expect(generated.ok).toBe(true);
      expect(server.requests).toHaveLength(1);
      const sent = server.requests[0];
      expect(sent.url).toBe('/chat/completions');
      expect(sent.authorization).toBe(`Bearer ${fixture.apiKey}`);
      expect(sent.body.model).toBe('deepseek-flash');
      expect(sent.body.max_tokens).toBe(2048);
      expect(sent.body.response_format).toEqual({ type: 'json_object' });
      expect(sent.rawBody).not.toContain(caseInput.notes);
      expect(sent.rawBody).not.toContain('内部备注-绝不发送');
      const messages = sent.body.messages as Array<{ role: string; content: string }>;
      expect(messages[0].role).toBe('system'); expect(messages[1].content).toContain('材料甲：双方约定');

      const result = generated.result!;
      expect(result.disclaimer).toBe('AI 生成内容 / 草稿，需要人工审核');
      expect(result.sources).toEqual(preview.sources);
      // 两个日期并列保留，不合并成同一个日期。
      expect(result.keyDates.map((item) => item.date)).toEqual(expect.arrayContaining(['2026-05-08', '2026-05-10']));
      expect(result.keyDates).toHaveLength(2);
      expect(result.conflicts).toHaveLength(1);
      expect(result.conflicts[0].positions.map((position) => position.text)).toEqual(['5 月 8 日交付（材料甲）', '5 月 10 日签收（材料乙）']);
      expect(result.conflicts[0].positions.map((position) => position.citations.map((citation) => citation.number))).toEqual([[3], [4]]);
      expect(result.conflicts[0].positions.map((position) => position.citations[0].targetId)).toEqual([fixture.docA, fixture.docB]);
      const sentNumbers = new Set(preview.sources.map((source) => source.number));
      const allCitations = [...result.knownFacts, ...result.keyDates, ...result.unverified, ...result.conflicts.flatMap((conflict) => conflict.positions)].flatMap((item) => item.citations);
      expect(allCitations.every((citation) => sentNumbers.has(citation.number))).toBe(true);
      // 无效编号 99 和没有来源的事实不能进入“已知事实”，只能标为待核实。
      expect(result.knownFacts.map((fact) => fact.text)).toEqual(['材料甲记载 2026 年 5 月 8 日交付。', '材料乙记载 2026 年 5 月 10 日签收。']);
      const unverifiedText = result.unverified.map((item) => item.text).join('|');
      expect(unverifiedText).toContain('无来源的猜测事实'); expect(unverifiedText).toContain('引用未发送编号的伪造事实'); expect(unverifiedText).toContain('无来源支撑的日期'); expect(unverifiedText).toContain('付款凭证是否提交');
      expect(result.unverified.every((item) => item.needsVerification && item.citations.every((citation) => sentNumbers.has(citation.number)))).toBe(true);
      expect(result.legalBasis).toHaveLength(1); expect(result.legalBasis[0]).toContain('需人工核实');

      const log = await readFile(fixture.logPath, 'utf8');
      expect(log).toContain('ai_summary_generated'); expect(log).toContain('deepseek-flash;sources=5');
      for (const forbidden of [fixture.apiKey, caseInput.notes, fixture.docAText, fixture.docBText, '证据内部备注', '请为以下案件生成供律师核对']) expect(log).not.toContain(forbidden);

      // 改模型后沿用旧预览 hash 必须拒绝，且不发送新请求。
      const stale = await fixture.service.generateSummary({ ...selection, fields: [...selection.fields], model: 'deepseek-v4-pro', contentHash: preview.contentHash, requestId: '22222222-2222-4222-8222-222222222222' });
      expect(stale).toMatchObject({ ok: false, error: { category: 'validation' } });
      expect(server.requests).toHaveLength(1);
      // 改变接收方地址后同样必须重新预览。
      await fixture.config.save({ baseUrl: `${server.baseUrl}/alt`, model: 'deepseek-flash', apiKey: '' });
      const staleBase = await fixture.service.generateSummary({ ...selection, fields: [...selection.fields], contentHash: preview.contentHash, requestId: '33333333-3333-4333-8333-333333333333' });
      expect(staleBase).toMatchObject({ ok: false, error: { category: 'validation' } });
      expect(server.requests).toHaveLength(1);
    } finally { await fixture.db.close(); }
  });

  it('重复提交只发一次、取消后无结果、并拦截无效与部分无效来源', async () => {
    let delayMs = 0; let reply = summaryJson;
    const server = await startServer((_request, response) => {
      const send = () => { if (response.writableEnded || response.destroyed) return; response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(chatResponse(reply)); };
      if (delayMs > 0) setTimeout(send, delayMs); else send();
    });
    const fixture = await createSummaryFixture(server.baseUrl);
    try {
      const selection = { caseId: fixture.caseRecord.id, model: 'deepseek-flash' as const, fields: ['caseName', 'description'] as const, documentIds: [fixture.docA, fixture.docB], evidenceIds: [fixture.evidence.id] };
      const { preview } = await fixture.service.prepareSummary({ ...selection, fields: [...selection.fields] });
      if (!preview) throw new Error('missing-preview');
      delayMs = 120;
      const sameRequestId = '44444444-4444-4444-8444-444444444444';
      const [first, second] = await Promise.all([
        fixture.service.generateSummary({ ...selection, fields: [...selection.fields], contentHash: preview.contentHash, requestId: sameRequestId }),
        fixture.service.generateSummary({ ...selection, fields: [...selection.fields], contentHash: preview.contentHash, requestId: sameRequestId })
      ]);
      expect(first.ok).toBe(true); expect(second.ok).toBe(true);
      expect(server.requests).toHaveLength(1);
      expect(second.result?.generatedAt).toBe(first.result?.generatedAt);

      delayMs = 400;
      const cancelId = '55555555-5555-4555-8555-555555555555';
      const pending = fixture.service.generateSummary({ ...selection, fields: [...selection.fields], contentHash: preview.contentHash, requestId: cancelId });
      const waitStart = Date.now();
      while (server.requests.length < 2 && Date.now() - waitStart < 2000) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(server.requests).toHaveLength(2);
      fixture.service.cancelSummary({ requestId: cancelId });
      const cancelled = await pending;
      expect(cancelled).toMatchObject({ ok: false, error: { category: 'cancelled' } });
      expect(cancelled.result).toBeUndefined();

      // 无效编号、部分无效编号和有效编号混用的解析边界。
      const sources = preview.sources;
      const draft = parseSummaryResponse(JSON.stringify({
        knownFacts: [{ text: '只有无效编号', sources: [99] }, { text: '部分无效编号', sources: [3, 99] }, { text: '来源正文夹带无效编号 来源 88', sources: [3] }],
        conflicts: [], keyDates: [], unverified: [], legalBasis: []
      }), sources, fixture.caseRecord.id, 'deepseek-flash');
      expect(draft.knownFacts).toEqual([]);
      expect(draft.unverified).toHaveLength(3);
      expect(draft.unverified[0].citations).toEqual([]);
      expect(draft.unverified[1].citations.map((citation) => citation.number)).toEqual([3]);
      expect(draft.unverified[2].citations.map((citation) => citation.number)).toEqual([3]);
      expect(draft.unverified[2].text).not.toContain('88');
      expect(draft.unverified.every((item) => item.needsVerification)).toBe(true);

      // 全部为空/无法解析时返回错误，不生成空话。
      reply = JSON.stringify({ knownFacts: [], conflicts: [], keyDates: [], unverified: [], legalBasis: [] });
      const empty = await fixture.service.generateSummary({ ...selection, fields: [...selection.fields], contentHash: preview.contentHash, requestId: '66666666-6666-4666-8666-666666666666' });
      expect(empty).toMatchObject({ ok: false, error: { category: 'response' } });
    } finally { await fixture.db.close(); }
  });

  it('安全保存 Key、固定短文本测试连接并区分密钥/余额/模型/网络错误', async () => {
    let mode: 'ok' | 'auth' | 'balance' | 'model' | 'server' = 'ok';
    const server = await startServer((request, response) => {
      if (mode === 'ok') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(chatResponse('OK')); return; }
      const errors = {
        auth: [401, 'invalid_api_key', 'Invalid API key'], balance: [402, 'insufficient_balance', 'Insufficient balance'],
        model: [404, 'model_not_found', 'Model not found'], server: [503, 'server_error', 'Service unavailable']
      } as const;
      const [status, code, message] = errors[mode];
      response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ error: { code, message } }));
    });
    const root = await mkdtemp(join(tmpdir(), 'plw-ai-config-')); roots.push(root);
    const gate = new WorkspaceMaintenanceGate();
    const config = new DeepSeekConfigService(root, gate, new DeepSeekClient(), fakeCipher());
    const key = 'sk-secret-config-key-987654321';
    try {
      const initial = await config.getPublicConfig();
      expect(initial).toMatchObject({ configured: false, baseUrl: 'https://api.deepseek.com', defaultBaseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', docsVerifiedOn: '2026-12-31' });
      expect(initial.models.map((item) => item.value)).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
      expect(JSON.stringify(initial)).not.toContain(key);

      const saved = await config.save({ baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: key });
      expect(saved.configured).toBe(true);
      expect(JSON.stringify(saved)).not.toContain(key);
      const credentialFile = await readFile(join(root, 'ai-credentials.json'), 'utf8');
      const providerFile = await readFile(join(root, 'ai-providers.json'), 'utf8');
      expect(credentialFile).not.toContain(key);
      expect(providerFile).not.toContain(key);
      expect(credentialFile).toContain('ENC:');
      expect(await config.readApiKey()).toBe(key);
      // 留空 Key 再次保存不覆盖已有密钥。
      await config.save({ baseUrl: server.baseUrl, model: 'deepseek-v4-pro', apiKey: '' });
      expect(await config.readApiKey()).toBe(key);
      expect((await config.getPublicConfig()).model).toBe('deepseek-v4-pro');

      const connected = await config.testConnection({ baseUrl: server.baseUrl, model: 'deepseek-flash' });
      expect(connected).toMatchObject({ ok: true, provider: 'deepseek', message: '连接成功，DeepSeek 可正常响应。' });
      expect(server.requests).toHaveLength(1);
      expect(server.requests[0].body.messages).toEqual([{ role: 'user', content: CONNECTION_TEST_PROMPT }]);
      expect(server.requests[0].body.max_tokens).toBe(32);
      expect(server.requests[0].rawBody).not.toContain('案件'); expect(server.requests[0].rawBody).not.toContain(caseInput.notes);
      expect(server.requests[0].authorization).toBe(`Bearer ${key}`);

      for (const [nextMode, category] of [['auth', 'auth'], ['balance', 'balance'], ['model', 'model'], ['server', 'network']] as const) {
        mode = nextMode;
        const failed = await config.testConnection({ baseUrl: server.baseUrl, model: 'deepseek-flash' });
        expect(failed).toMatchObject({ ok: false, category });
        expect(failed.message.length).toBeGreaterThan(4);
      }
      mode = 'ok';
      const network = await config.testConnection({ baseUrl: 'http://127.0.0.1:1', model: 'deepseek-flash', apiKey: key });
      expect(network).toMatchObject({ ok: false, category: 'network' });
      const noKey = await config.testConnection({ baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: '' }).catch(() => ({ ok: false, category: 'config' }));
      expect(noKey.ok).toBe(true); // 已有保存密钥时留空仍可用。

      const unavailable = new DeepSeekConfigService(join(root, 'unavailable'), gate, new DeepSeekClient(), fakeCipher(false));
      await expect(unavailable.save({ baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: key })).rejects.toThrow('安全存储不可用');
      expect((await unavailable.getPublicConfig()).configured).toBe(false);
    } finally {
      const leftover = new DeepSeekConfigService(root, gate, new DeepSeekClient(), fakeCipher());
      await leftover.save({ baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: '' }).catch(() => undefined);
    }
  });
  it('当前生效厂商切换为通义千问后，摘要生成走统一适配器且不发送 response_format / thinking', async () => {
    const server = await startServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(chatResponse(summaryJson));
    });
    const fixture = await createSummaryFixture(server.baseUrl);
    try {
      const qwenKey = 'sk-qwen-summary-key-333';
      const saved = await fixture.config.save({ provider: 'qwen', baseUrl: server.baseUrl, model: 'qwen3.8-flash', apiKey: qwenKey });
      expect(saved).toMatchObject({ activeProvider: 'qwen', activeProviderLabel: '通义千问' });
      const options = await fixture.service.getOptions({ caseId: fixture.caseRecord.id });
      expect(options).toMatchObject({ configured: true, provider: 'qwen', providerLabel: '自定义 通义千问 API 地址', defaultModel: 'qwen3.8-flash' });
      expect(options.models.map((item) => item.value)).toEqual(['qwen3.8-flash', 'qwen4-max']);

      // 不属于当前生效厂商的模型不能用于发送预览/生成。
      await expect(fixture.service.prepareSummary({ caseId: fixture.caseRecord.id, model: 'deepseek-flash', fields: ['caseName'], documentIds: [], evidenceIds: [] }))
        .rejects.toThrow();

      const selection = { caseId: fixture.caseRecord.id, model: 'qwen3.8-flash', fields: ['caseName', 'description'], documentIds: [fixture.docA], evidenceIds: [] };
      const prepared = await fixture.service.prepareSummary(selection);
      const preview = prepared.preview;
      expect(preview).not.toBeNull();
      if (!preview) throw new Error('missing-preview');
      expect(preview.provider).toBe('qwen');
      expect(preview.providerLabel).toBe('自定义 通义千问 API 地址');
      expect(preview.endpoint).toBe(`${server.baseUrl}/chat/completions`);
      expect(server.requests).toHaveLength(0);
      const generated = await fixture.service.generateSummary({ ...selection, contentHash: preview.contentHash, requestId: '77777777-7777-4777-8777-777777777771' });
      expect(generated.ok).toBe(true);
      expect(generated.result?.model).toBe('qwen3.8-flash');
      expect(server.requests).toHaveLength(1);
      const sent = server.requests[0];
      expect(sent.authorization).toBe(`Bearer ${qwenKey}`);
      expect(sent.body.model).toBe('qwen3.8-flash');
      expect(sent.body).not.toHaveProperty('thinking');
      expect(sent.body).not.toHaveProperty('response_format');
      const log = await readFile(fixture.logPath, 'utf8');
      expect(log).not.toContain(qwenKey);
    } finally { await fixture.db.close(); }
  });

  it('当前生效厂商切换为 Google Gemini 或 Anthropic Claude 后，摘要预览与生成本别走各自原生协议', async () => {
    const server = await startServer((request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      if (request.url.includes(':generateContent')) {
        response.end(JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: '内部思考', thought: true }, { text: summaryJson }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 }
        }));
        return;
      }
      response.end(JSON.stringify({
        type: 'message',
        role: 'assistant',
        content: [{ type: 'thinking', thinking: '内部思考' }, { type: 'text', text: summaryJson }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 100, output_tokens: 50 }
      }));
    });
    const fixture = await createSummaryFixture(server.baseUrl);
    try {
      const geminiKey = 'sk-gemini-summary-key-444';
      await fixture.config.save({ provider: 'gemini', baseUrl: server.baseUrl, model: 'gemini-3.8-flash', apiKey: geminiKey });
      const geminiOptions = await fixture.service.getOptions({ caseId: fixture.caseRecord.id });
      expect(geminiOptions).toMatchObject({ configured: true, provider: 'gemini', providerLabel: '自定义 Google Gemini API 地址', defaultModel: 'gemini-3.8-flash' });
      expect(geminiOptions.models.map((item) => item.value)).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite']);
      const geminiSelection = { caseId: fixture.caseRecord.id, model: 'gemini-3.8-flash', fields: ['caseName', 'description'], documentIds: [fixture.docA, fixture.docB], evidenceIds: [] };
      const geminiPrepared = await fixture.service.prepareSummary(geminiSelection);
      expect(geminiPrepared.preview?.endpoint).toBe(`${server.baseUrl}/models/gemini-3.8-flash:generateContent`);
      const geminiGenerated = await fixture.service.generateSummary({ ...geminiSelection, contentHash: geminiPrepared.preview!.contentHash, requestId: '88888888-8888-4888-8888-888888888881' });
      expect(geminiGenerated.ok).toBe(true);
      expect(geminiGenerated.result?.model).toBe('gemini-3.8-flash');
      expect(geminiGenerated.result?.knownFacts.map((fact) => fact.text)).toEqual(['材料甲记载 2026 年 5 月 8 日交付。', '材料乙记载 2026 年 5 月 10 日签收。']);
      const geminiSent = server.requests[0];
      expect(geminiSent.url).toBe('/models/gemini-3.8-flash:generateContent');
      expect(geminiSent.authorization).toBe('');
      expect(geminiSent.body).not.toHaveProperty('thinking');
      expect(geminiSent.body).not.toHaveProperty('messages');
      const geminiSystem = (geminiSent.body.systemInstruction as { parts: Array<{ text: string }> }).parts[0].text;
      expect(geminiSystem).toContain('案件摘要助手');
      expect((geminiSent.body.generationConfig as Record<string, unknown>)).toMatchObject({ responseMimeType: 'application/json' });
      expect(geminiSent.rawBody).not.toContain(caseInput.notes);
      expect(geminiSent.rawBody).not.toContain('内部备注-绝不发送');

      const claudeKey = 'sk-claude-summary-key-555';
      await fixture.config.save({ provider: 'anthropic', baseUrl: server.baseUrl, model: 'claude-sonnet-5-6', apiKey: claudeKey });
      const claudeOptions = await fixture.service.getOptions({ caseId: fixture.caseRecord.id });
      expect(claudeOptions).toMatchObject({ configured: true, provider: 'anthropic', providerLabel: '自定义 Anthropic Claude API 地址', defaultModel: 'claude-sonnet-5-6' });
      expect(claudeOptions.models.map((item) => item.value)).toEqual(['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5']);
      const claudeSelection = { caseId: fixture.caseRecord.id, model: 'claude-sonnet-5-6', fields: ['caseName', 'description'], documentIds: [fixture.docB], evidenceIds: [] };
      const claudePrepared = await fixture.service.prepareSummary(claudeSelection);
      expect(claudePrepared.preview?.endpoint).toBe(`${server.baseUrl}/v1/messages`);
      const claudeGenerated = await fixture.service.generateSummary({ ...claudeSelection, contentHash: claudePrepared.preview!.contentHash, requestId: '99999999-9999-4999-8999-999999999991' });
      expect(claudeGenerated.ok).toBe(true);
      expect(claudeGenerated.result?.model).toBe('claude-sonnet-5-6');
      const claudeSent = server.requests[1];
      expect(claudeSent.url).toBe('/v1/messages');
      expect(claudeSent.authorization).toBe('');
      expect(claudeSent.body).toMatchObject({ model: 'claude-sonnet-5-6', max_tokens: 4096, stream: false, output_config: { effort: 'low' } });
      expect(typeof claudeSent.body.system).toBe('string');
      expect((claudeSent.body.messages as Array<{ role: string }>)[0].role).toBe('user');
      expect(claudeSent.body).not.toHaveProperty('response_format');
      expect(claudeSent.rawBody).not.toContain(caseInput.notes);

      const log = await readFile(fixture.logPath, 'utf8');
      expect(log).not.toContain(geminiKey);
      expect(log).not.toContain(claudeKey);
    } finally { await fixture.db.close(); }
  });

});
