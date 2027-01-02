import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { AI_PROVIDER_PROFILES, type AiProviderId } from '../../shared/ai';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { AiConfigService, type SecretCipher } from './ai-config-service';
import { AiRequestError, OpenAiCompatibleClient } from './openai-compatible-client';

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
  if (!address || typeof address === 'string') throw new Error('test-server');
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests };
}

function fakeCipher(available = true): SecretCipher {
  return {
    isAvailable: () => available,
    encrypt: (value) => `ENC:${Buffer.from(value, 'utf8').toString('base64')}`,
    decrypt: (encrypted) => { if (!encrypted.startsWith('ENC:')) throw new Error('bad-cipher'); return Buffer.from(encrypted.slice(4), 'base64').toString('utf8'); }
  };
}

function chatOk(content = 'OK'): string {
  return JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
}

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'plw-ai-multi-')); roots.push(root); return root;
}

it('厂商 profile 覆盖已核实的七家服务，协议与文档核对信息齐全', () => {
  expect(AI_PROVIDER_PROFILES.map((item) => item.id)).toEqual(['deepseek', 'openai', 'anthropic', 'gemini', 'qwen', 'kimi', 'zhipu']);
  expect(AI_PROVIDER_PROFILES.map((item) => `${item.id}:${item.protocol}`)).toEqual([
    'deepseek:openai-compatible',
    'openai:openai',
    'anthropic:anthropic',
    'gemini:gemini',
    'qwen:openai-compatible',
    'kimi:openai-compatible',
    'zhipu:openai-compatible'
  ]);
  for (const profile of AI_PROVIDER_PROFILES) {
    expect(['openai', 'openai-compatible', 'anthropic', 'gemini']).toContain(profile.protocol);
    expect(profile.baseUrl.startsWith('https://')).toBe(true);
    expect(profile.docsUrl.startsWith('https://')).toBe(true);
    expect(profile.docsVerifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(profile.models.length).toBeGreaterThanOrEqual(2);
    expect(profile.models.some((model) => model.value === profile.defaultModel)).toBe(true);
    expect(profile.models.every((model) => /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(model.value))).toBe(true);
  }
  expect(AI_PROVIDER_PROFILES.find((item) => item.id === 'openai')).toMatchObject({
    displayName: 'OpenAI', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-6.2-sol'
  });
  expect(AI_PROVIDER_PROFILES.find((item) => item.id === 'anthropic')).toMatchObject({
    displayName: 'Anthropic Claude', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-sonnet-5-6'
  });
  expect(AI_PROVIDER_PROFILES.find((item) => item.id === 'gemini')).toMatchObject({
    displayName: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', defaultModel: 'gemini-3.8-flash'
  });
});

it('旧版 v1 DeepSeek 配置与加密 Key 无损读取；首次写入前保留旧文件，写入后清理并可重启一致恢复', async () => {
  const server = await startServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(chatOk('OK')); });
  const root = await tempRoot();
  const cipher = fakeCipher();
  const legacyKey = 'sk-legacy-deepseek-key-000';
  const deepseekSettings = JSON.stringify({ version: 1, provider: 'deepseek', baseUrl: server.baseUrl, model: 'deepseek-v4-pro' });
  const deepseekCredential = JSON.stringify({ version: 1, provider: 'deepseek', encryptedKey: cipher.encrypt(legacyKey) });
  await writeFile(join(root, 'ai-settings.json'), deepseekSettings, 'utf8');
  await writeFile(join(root, 'ai-credential.json'), deepseekCredential, 'utf8');

  const gate = new WorkspaceMaintenanceGate();
  const first = new AiConfigService(root, gate, new OpenAiCompatibleClient(), cipher);
  const initial = await first.getPublicConfig();
  expect(initial).toMatchObject({ version: 2, activeProvider: 'deepseek', configured: true });
  expect(initial.providers.find((item) => item.id === 'deepseek')).toMatchObject({ baseUrl: server.baseUrl, model: 'deepseek-v4-pro', configured: true });
  expect(initial.providers.find((item) => item.id === 'qwen')).toMatchObject({ baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', configured: false });
  expect(await first.readApiKey()).toBe(legacyKey);
  // 只读读取不删除旧文件、不写新文件。
  expect(await readFile(join(root, 'ai-settings.json'), 'utf8')).toBe(deepseekSettings);
  expect(await readFile(join(root, 'ai-credential.json'), 'utf8')).toBe(deepseekCredential);
  expect((await readdir(root)).filter((name) => name.startsWith('ai-'))).toEqual(['ai-credential.json', 'ai-settings.json']);

  // 保存通义千问：先写入新凭据（迁移旧 DeepSeek 密文 + 新密文）和新配置，成功后才清理旧文件并切换生效厂商。
  const qwenKey = 'sk-qwen-key-222';
  const saved = await first.save({ provider: 'qwen', baseUrl: server.baseUrl, model: 'qwen3.8-flash', apiKey: qwenKey });
  expect(saved).toMatchObject({ activeProvider: 'qwen', activeProviderLabel: '通义千问' });
  expect(saved.providers.find((item) => item.id === 'deepseek')?.configured).toBe(true);
  expect(saved.providers.find((item) => item.id === 'qwen')?.configured).toBe(true);
  const files = await readdir(root);
  expect(files).not.toContain('ai-settings.json');
  expect(files).not.toContain('ai-credential.json');
  const providersRaw = await readFile(join(root, 'ai-providers.json'), 'utf8');
  const credentialsRaw = await readFile(join(root, 'ai-credentials.json'), 'utf8');
  for (const raw of [providersRaw, credentialsRaw]) {
    expect(raw).not.toContain(legacyKey);
    expect(raw).not.toContain(qwenKey);
  }
  expect(JSON.parse(credentialsRaw)).toMatchObject({ version: 2 });
  expect(JSON.parse(providersRaw)).toMatchObject({ version: 2, activeProvider: 'qwen' });

  // 模拟重启：新实例读取同一根目录，生效厂商、各厂商配置与 Key 状态保持一致。
  const restarted = new AiConfigService(root, gate, new OpenAiCompatibleClient(), cipher);
  const afterRestart = await restarted.getPublicConfig();
  expect(afterRestart).toMatchObject({ activeProvider: 'qwen', activeProviderLabel: '通义千问' });
  expect(afterRestart.providers.find((item) => item.id === 'deepseek')).toMatchObject({ model: 'deepseek-v4-pro', configured: true });
  expect(afterRestart.providers.find((item) => item.id === 'qwen')).toMatchObject({ model: 'qwen3.8-flash', configured: true });
  expect(await restarted.readStoredApiKey('deepseek')).toBe(legacyKey);
  expect(await restarted.readStoredApiKey('qwen')).toBe(qwenKey);

  // 只保存另一家厂商的配置不改变当前生效厂商；没有 Key 的厂商保存失败也不影响其他配置。
  await expect(restarted.save({ provider: 'kimi', baseUrl: server.baseUrl, model: 'kimi-k2.6', apiKey: '' })).rejects.toThrow('请填写 Kimi API Key');
  expect((await restarted.getPublicConfig()).activeProvider).toBe('qwen');
  await restarted.save({ provider: 'kimi', baseUrl: server.baseUrl, model: 'kimi-k2.6', apiKey: 'sk-kimi-333' });
  const finalView = await restarted.getPublicConfig();
  expect(finalView.activeProvider).toBe('kimi');
  expect(finalView.providers.find((item) => item.id === 'qwen')?.configured).toBe(true);
  expect(finalView.providers.find((item) => item.id === 'deepseek')?.model).toBe('deepseek-v4-pro');
});

it('连接测试与密钥严格按厂商隔离：空 Key 只读取该厂商已保存密钥，错误文案使用对应厂商名称', async () => {
  const server = await startServer((req, res) => {
    if (req.body.messages && Array.isArray(req.body.messages) && (req.body.messages[0] as { content?: string }).content === 'fail-401') {
      res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { code: 'invalid_api_key', message: 'bad key' } })); return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(chatOk('OK'));
  });
  const root = await tempRoot();
  const config = new AiConfigService(root, new WorkspaceMaintenanceGate(), new OpenAiCompatibleClient(), fakeCipher());
  await config.save({ provider: 'deepseek', baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: 'sk-deepseek-only' });

  const before = await config.testConnection({ provider: 'qwen', baseUrl: server.baseUrl, model: 'qwen3.8-flash', apiKey: '' });
  expect(before).toMatchObject({ ok: false, provider: 'qwen', category: 'config' });
  expect(before.message).toContain('通义千问');
  expect(before.message).not.toContain('DeepSeek');
  expect(server.requests).toHaveLength(0); // 未拿 DeepSeek 的 Key 去请求通义千问。

  const deepseek = await config.testConnection({ provider: 'deepseek', baseUrl: server.baseUrl, model: 'deepseek-flash', apiKey: '' });
  expect(deepseek).toMatchObject({ ok: true, provider: 'deepseek' });
  expect(server.requests[0].authorization).toBe('Bearer sk-deepseek-only');

  const qwen = await config.testConnection({ provider: 'qwen', baseUrl: server.baseUrl, model: 'qwen3.8-flash', apiKey: 'sk-qwen-only' });
  expect(qwen).toMatchObject({ ok: true, provider: 'qwen', message: '连接成功，通义千问 可正常响应。' });
  expect(server.requests[1].authorization).toBe('Bearer sk-qwen-only');
  expect(server.requests[1].body).not.toHaveProperty('thinking');

  // 不存在的通义千问密钥不匹配时返回错误分类，不泄漏密钥。
  const bad = await config.testConnection({ provider: 'qwen', baseUrl: 'http://127.0.0.1:1', model: 'qwen3.8-flash', apiKey: 'sk-qwen-wrong' });
  expect(bad).toMatchObject({ ok: false, provider: 'qwen', category: 'network' });
  expect(bad.message).toContain('通义千问');
  expect(bad.message).not.toContain('sk-qwen-wrong');
});

it('统一 OpenAI 兼容客户端只对支持厂商附带 thinking / response_format，并覆盖错误分类与取消', async () => {
  let mode: 'ok' | 'auth' | 'balance' | 'model' | 'rate' | 'server' | 'empty' = 'ok';
  const server = await startServer((_req, res) => {
    if (mode === 'ok') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(chatOk('OK')); return; }
    if (mode === 'empty') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: {} }] })); return; }
    const errors = {
      auth: [401, 'invalid_api_key', 'Invalid key'], balance: [402, 'insufficient_quota', 'Insufficient quota'],
      model: [404, 'model_not_found', 'Model not found'], rate: [429, 'rate_limit_exceeded', 'Too many requests'],
      server: [503, 'server_error', 'Unavailable']
    } as const;
    const [status, code, message] = errors[mode];
    res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { code, message } }));
  });
  const client = new OpenAiCompatibleClient();

  const jsonChat = async (provider: AiProviderId) => {
    await client.chat({ provider, baseUrl: server.baseUrl, apiKey: 'sk-test', model: AI_PROVIDER_PROFILES.find((item) => item.id === provider)!.defaultModel, messages: [{ role: 'user', content: 'hi' }], maxTokens: 16, responseFormatJson: true });
    return server.requests[server.requests.length - 1].body;
  };
  const deepseekBody = await jsonChat('deepseek');
  expect(deepseekBody.thinking).toEqual({ type: 'disabled' });
  expect(deepseekBody.response_format).toEqual({ type: 'json_object' });
  const kimiBody = await jsonChat('kimi');
  expect(kimiBody.thinking).toEqual({ type: 'disabled' });
  expect(kimiBody.response_format).toEqual({ type: 'json_object' });
  for (const provider of ['qwen', 'zhipu'] as const) {
    const body = await jsonChat(provider);
    expect(body).not.toHaveProperty('thinking');
    expect(body).not.toHaveProperty('response_format');
  }

  for (const [nextMode, category] of [['auth', 'auth'], ['balance', 'balance'], ['model', 'model'], ['rate', 'rate_limit'], ['server', 'network'], ['empty', 'response']] as const) {
    mode = nextMode;
    const error = await client.chat({ provider: 'qwen', baseUrl: server.baseUrl, apiKey: 'sk-test', model: 'qwen3.8-flash', messages: [{ role: 'user', content: 'hi' }], maxTokens: 16 }).catch((reason) => reason);
    expect(error).toBeInstanceOf(AiRequestError);
    expect((error as AiRequestError).category).toBe(category);
    expect((error as AiRequestError).message).not.toContain('DeepSeek');
  }

  // 取消：服务端保持连接时 abort 应归类为 cancelled。
  const slowServer = await startServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '部分' } }] })}\n\n`);
  });
  const controller = new AbortController();
  const pending = client.streamChat({ provider: 'qwen', baseUrl: slowServer.baseUrl, apiKey: 'sk-test', model: 'qwen3.8-flash', messages: [{ role: 'user', content: 'hi' }], maxTokens: 16, signal: controller.signal, onDelta: () => undefined }).catch((reason) => reason);
  setTimeout(() => controller.abort(), 30);
  const cancelled = await pending;
  expect(cancelled).toBeInstanceOf(AiRequestError);
  expect((cancelled as AiRequestError).category).toBe('cancelled');
  expect(slowServer.requests[0].body).not.toHaveProperty('thinking');
});

it('AI 配置与加密凭据不进入案件备份归档 allowlist，备份目录/归档不会产生明文密钥副本', async () => {
  const root = await tempRoot();
  const config = new AiConfigService(root, new WorkspaceMaintenanceGate(), new OpenAiCompatibleClient(), fakeCipher());
  await config.save({ provider: 'qwen', baseUrl: 'http://127.0.0.1:9', model: 'qwen3.8-flash', apiKey: 'sk-backup-secret-key' });
  const backupSource = await readFile(join(process.cwd(), 'src/main/storage/consistent-backup-snapshot.ts'), 'utf8');
  const formatSource = await readFile(join(process.cwd(), 'src/main/storage/backup-format.ts'), 'utf8');
  const restoreSwapSource = await readFile(join(process.cwd(), 'src/main/storage/restore-swap.ts'), 'utf8');
  for (const source of [backupSource, formatSource, restoreSwapSource]) {
    expect(source).not.toContain('ai-providers.json');
    expect(source).not.toContain('ai-credentials.json');
    expect(source).not.toContain('ai-settings.json');
    expect(source).not.toContain('ai-credential.json');
  }
  // 应用数据根目录内的 AI 文件只有配置与密文，不含明文 Key；备份只取 database / config/settings.json / files。
  const entries = await readdir(root);
  expect(entries.sort()).toEqual(['ai-credentials.json', 'ai-providers.json']);
  for (const entry of entries) {
    const raw = await readFile(join(root, entry), 'utf8');
    expect(raw).not.toContain('sk-backup-secret-key');
  }
});
