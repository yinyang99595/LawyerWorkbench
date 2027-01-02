import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { AiClient } from './ai-client';
import { AiConfigService, type SecretCipher } from './ai-config-service';
import { ANTHROPIC_API_VERSION } from './anthropic-client';
import { AiRequestError, CONNECTION_TEST_PROMPT } from './ai-errors';

const roots: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); })));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  rawBody: string;
}

async function startServer(handler: (request: CapturedRequest, response: ServerResponse) => void): Promise<{ baseUrl: string; requests: CapturedRequest[] }> {
  const requests: CapturedRequest[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(req.headers)) headers[key.toLowerCase()] = Array.isArray(value) ? value.join(',') : String(value ?? '');
      const captured = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers,
        body: rawBody ? JSON.parse(rawBody) as Record<string, unknown> : {},
        rawBody
      };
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

function fakeCipher(): SecretCipher {
  return {
    isAvailable: () => true,
    encrypt: (value) => `ENC:${Buffer.from(value, 'utf8').toString('base64')}`,
    decrypt: (encrypted) => {
      if (!encrypted.startsWith('ENC:')) throw new Error('bad-cipher');
      return Buffer.from(encrypted.slice(4), 'base64').toString('utf8');
    }
  };
}

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'plw-ai-native-'));
  roots.push(root);
  return root;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function sseStart(res: ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
}

function sseData(res: ServerResponse, data: unknown): void {
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

const openAiCompletion = (content: string) => JSON.stringify({
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }],
  usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 }
});

const anthropicMessage = (content: string) => JSON.stringify({
  type: 'message',
  role: 'assistant',
  content: [{ type: 'thinking', thinking: '不应被当作回答发送给用户' }, { type: 'text', text: content }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 12, output_tokens: 4 }
});

const geminiMessage = (content: string) => JSON.stringify({
  candidates: [{ content: { role: 'model', parts: [{ text: '不应被当作回答发送给用户', thought: true }, { text: content }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 2, totalTokenCount: 10 }
});

it('OpenAI 官方 Chat Completions：使用 developer/max_completion_tokens/reasoning_effort/json_object，流式只消费可见文本', async () => {
  let streaming = false;
  const server = await startServer((_request, res) => {
    if (!streaming) { json(res, 200, JSON.parse(openAiCompletion('{"ok":true}'))); return; }
    sseStart(res);
    sseData(res, { choices: [{ delta: { content: '你' } }] });
    sseData(res, { choices: [{ delta: { content: '好' } }] });
    sseData(res, { choices: [{ delta: {}, finish_reason: 'stop' }] });
    res.write('data: [DONE]\n\n');
    res.end();
  });
  const client = new AiClient();
  const result = await client.chat({
    provider: 'openai', baseUrl: server.baseUrl, apiKey: 'sk-openai-test', model: 'gpt-6.2-sol',
    messages: [{ role: 'system', content: '系统指令' }, { role: 'user', content: '用户问题' }],
    maxTokens: 2000, responseFormatJson: true
  });
  expect(result.content).toBe('{"ok":true}');
  expect(result.usage).toEqual({ promptTokens: 5, completionTokens: 2, totalTokens: 7 });
  const sent = server.requests[0];
  expect(sent.url).toBe('/chat/completions');
  expect(sent.headers.authorization).toBe('Bearer sk-openai-test');
  expect(sent.body).toMatchObject({
    model: 'gpt-6.2-sol',
    max_completion_tokens: 2000,
    reasoning_effort: 'low',
    response_format: { type: 'json_object' },
    stream: false
  });
  expect(sent.body).not.toHaveProperty('max_tokens');
  expect(sent.body).not.toHaveProperty('thinking');
  expect((sent.body.messages as Array<{ role: string }>)[0].role).toBe('developer');

  streaming = true;
  const deltas: string[] = [];
  const streamed = await client.streamChat({
    provider: 'openai', baseUrl: server.baseUrl, apiKey: 'sk-openai-test', model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: '用户问题' }], maxTokens: 2000, responseFormatJson: true,
    onDelta: (text) => deltas.push(text)
  });
  expect(streamed.content).toBe('你好');
  expect(deltas).toEqual(['你', '好']);
  expect(server.requests[1].body.stream).toBe(true);
  expect(server.requests[1].body).not.toHaveProperty('response_format');
  expect(server.requests[1].body).not.toHaveProperty('thinking');

  streaming = false;
  const connected = await client.testConnection({ provider: 'openai', baseUrl: server.baseUrl, apiKey: 'sk-openai-test', model: 'gpt-6.2-sol' });
  expect(connected).toMatchObject({ ok: true, provider: 'openai', message: '连接成功，OpenAI 可正常响应。' });
  const connectionRequest = server.requests[2];
  expect(connectionRequest.body.max_completion_tokens).toBe(1024);
  expect(connectionRequest.body).not.toHaveProperty('max_tokens');
  expect((connectionRequest.body.messages as Array<{ content: string }>)[0].content).toBe(CONNECTION_TEST_PROMPT);
});

it('Anthropic 原生 Messages：system 顶层、版本头、只消费 text 块/文本增量，并按模型能力发送思考参数', async () => {
  const server = await startServer((_request, res) => {
    json(res, 200, JSON.parse(anthropicMessage('回答')));
  });
  const client = new AiClient();
  const result = await client.chat({
    provider: 'anthropic', baseUrl: server.baseUrl, apiKey: 'sk-ant-test', model: 'claude-sonnet-5-6',
    messages: [{ role: 'system', content: '系统指令' }, { role: 'user', content: '用户问题' }], maxTokens: 800
  });
  expect(result.content).toBe('回答');
  expect(result.usage).toEqual({ promptTokens: 12, completionTokens: 4, totalTokens: 16 });
  const sent = server.requests[0];
  expect(sent.url).toBe('/v1/messages');
  expect(sent.headers['x-api-key']).toBe('sk-ant-test');
  expect(sent.headers['anthropic-version']).toBe(ANTHROPIC_API_VERSION);
  expect(sent.headers.authorization).toBeUndefined();
  expect(sent.body).toMatchObject({
    model: 'claude-sonnet-5-6',
    system: '系统指令',
    messages: [{ role: 'user', content: '用户问题' }],
    max_tokens: 4096,
    stream: false,
    output_config: { effort: 'low' }
  });
  expect(sent.body).not.toHaveProperty('thinking');
  expect(sent.body).not.toHaveProperty('temperature');

  await client.chat({
    provider: 'anthropic', baseUrl: server.baseUrl, apiKey: 'sk-ant-test', model: 'claude-haiku-5-5',
    messages: [{ role: 'user', content: 'hi' }], maxTokens: 800
  });
  const haiku = server.requests[1];
  expect(haiku.body).toMatchObject({ max_tokens: 800, thinking: { type: 'disabled' }, output_config: { effort: 'low' } });

  // 自定义模型不发送未经核实的 thinking / output_config 字段。
  await client.chat({
    provider: 'anthropic', baseUrl: server.baseUrl, apiKey: 'sk-ant-test', model: 'my-custom-claude',
    messages: [{ role: 'user', content: 'hi' }], maxTokens: 800
  });
  const custom = server.requests[2];
  expect(custom.body.max_tokens).toBe(800);
  expect(custom.body).not.toHaveProperty('thinking');
  expect(custom.body).not.toHaveProperty('output_config');
  expect(custom.body).not.toHaveProperty('thinkingConfig');

  const connected = await client.testConnection({ provider: 'anthropic', baseUrl: server.baseUrl, apiKey: 'sk-ant-test', model: 'claude-sonnet-5-6' });
  expect(connected).toMatchObject({ ok: true, provider: 'anthropic', message: '连接成功，Anthropic Claude 可正常响应。' });
  expect(server.requests[3].url).toBe('/v1/messages');
  expect((server.requests[3].body.messages as Array<{ content: string }>)[0].content).toBe(CONNECTION_TEST_PROMPT);
});

it('Anthropic 流式：忽略 thinking_delta，正确拼接 text_delta、停止原因与 usage，并支持取消', async () => {
  let slow = false;
  const server = await startServer((_request, res) => {
    sseStart(res);
    if (slow) {
      sseData(res, { type: 'message_start', message: { usage: { input_tokens: 12, output_tokens: 1 } } });
      sseData(res, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '部分' } });
      return;
    }
    sseData(res, { type: 'message_start', message: { usage: { input_tokens: 12, output_tokens: 1 } } });
    sseData(res, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '内部思考' } });
    sseData(res, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '你' } });
    sseData(res, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '好' } });
    sseData(res, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } });
    sseData(res, { type: 'message_stop' });
    res.end();
  });
  const client = new AiClient();
  const deltas: string[] = [];
  const result = await client.streamChat({
    provider: 'anthropic', baseUrl: server.baseUrl, apiKey: 'sk-ant-test', model: 'claude-sonnet-5-6',
    messages: [{ role: 'user', content: 'hi' }], maxTokens: 2000, onDelta: (text) => deltas.push(text)
  });
  expect(result.content).toBe('你好');
  expect(deltas).toEqual(['你', '好']);
  expect(result.usage).toEqual({ promptTokens: 12, completionTokens: 4, totalTokens: 16 });
  expect(server.requests[0].body.stream).toBe(true);

  slow = true;
  const controller = new AbortController();
  const pending = client.streamChat({
    provider: 'anthropic', baseUrl: server.baseUrl, apiKey: 'sk-ant-test', model: 'claude-sonnet-5-6',
    messages: [{ role: 'user', content: 'hi' }], maxTokens: 2000, signal: controller.signal, onDelta: () => undefined
  }).catch((error) => error);
  setTimeout(() => controller.abort(), 40);
  const cancelled = await pending;
  expect(cancelled).toBeInstanceOf(AiRequestError);
  expect((cancelled as AiRequestError).category).toBe('cancelled');
});

it('Anthropic 错误分类：密钥、余额、模型、限流、服务不可用与流内错误', async () => {
  let failure: { status: number; body: unknown } | 'stream-error' = { status: 401, body: { error: { type: 'authentication_error', message: 'invalid x-api-key' } } };
  const server = await startServer((_request, res) => {
    if (failure === 'stream-error') {
      sseStart(res);
      sseData(res, { type: 'error', error: { type: 'overloaded_error', message: 'overloaded' } });
      res.end();
      return;
    }
    json(res, failure.status, failure.body);
  });
  const client = new AiClient();
  const cases: Array<[number, string, string, string]> = [
    [401, 'authentication_error', 'invalid x-api-key', 'auth'],
    [402, 'billing_error', 'credit balance is too low', 'balance'],
    [429, 'rate_limit_error', 'You have reached your API usage limits', 'balance'],
    [429, 'rate_limit_error', 'rate limit exceeded', 'rate_limit'],
    [404, 'not_found_error', 'model: claude-missing not found', 'model'],
    [529, 'overloaded_error', 'overloaded', 'network'],
    [500, 'api_error', 'internal error', 'network']
  ];
  for (const [status, type, message, category] of cases) {
    failure = { status, body: { type: 'error', error: { type, message } } };
    const error = await client.chat({
      provider: 'anthropic', baseUrl: server.baseUrl, apiKey: 'sk-ant-test', model: 'claude-sonnet-5-6',
      messages: [{ role: 'user', content: 'hi' }], maxTokens: 64
    }).catch((reason) => reason);
    expect(error, `${status} ${type}`).toBeInstanceOf(AiRequestError);
    expect((error as AiRequestError).category, `${status} ${type}`).toBe(category);
    expect((error as AiRequestError).message).not.toContain('sk-ant-test');
  }
  failure = 'stream-error';
  const streamError = await client.streamChat({
    provider: 'anthropic', baseUrl: server.baseUrl, apiKey: 'sk-ant-test', model: 'claude-sonnet-5-6',
    messages: [{ role: 'user', content: 'hi' }], maxTokens: 64, onDelta: () => undefined
  }).catch((reason) => reason);
  expect(streamError).toBeInstanceOf(AiRequestError);
  expect((streamError as AiRequestError).category).toBe('network');
});

it('Google Gemini 原生 generateContent：x-goog-api-key、systemInstruction、responseMimeType 与 thought 过滤', async () => {
  let streaming = false;
  const server = await startServer((_request, res) => {
    if (!streaming) { json(res, 200, JSON.parse(geminiMessage('{"ok":true}'))); return; }
    sseStart(res);
    sseData(res, { candidates: [{ content: { role: 'model', parts: [{ text: '内部思考', thought: true }] } }] });
    sseData(res, { candidates: [{ content: { role: 'model', parts: [{ text: '你' }] } }] });
    sseData(res, { candidates: [{ content: { role: 'model', parts: [{ text: '好' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 2, totalTokenCount: 10 } });
    res.end();
  });
  const client = new AiClient();
  const result = await client.chat({
    provider: 'gemini', baseUrl: server.baseUrl, apiKey: 'sk-gemini-test', model: 'gemini-3.8-flash',
    messages: [{ role: 'system', content: '系统指令' }, { role: 'user', content: '用户问题' }], maxTokens: 2048,
    responseFormatJson: true
  });
  expect(result.content).toBe('{"ok":true}');
  expect(result.usage).toEqual({ promptTokens: 8, completionTokens: 2, totalTokens: 10 });
  const sent = server.requests[0];
  expect(sent.url).toBe('/models/gemini-3.8-flash:generateContent');
  expect(sent.headers['x-goog-api-key']).toBe('sk-gemini-test');
  expect(sent.headers.authorization).toBeUndefined();
  expect(sent.body).toMatchObject({
    contents: [{ role: 'user', parts: [{ text: '用户问题' }] }],
    systemInstruction: { parts: [{ text: '系统指令' }] },
    generationConfig: {
      maxOutputTokens: 2048,
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingLevel: 'LOW' }
    }
  });
  expect(sent.body).not.toHaveProperty('thinking');
  expect(sent.body).not.toHaveProperty('messages');

  await client.chat({
    provider: 'gemini', baseUrl: `${server.baseUrl}/v1beta`, apiKey: 'sk-gemini-test', model: 'gemini-3.5-flash',
    messages: [{ role: 'user', content: 'hi' }], maxTokens: 512
  });
  const stable = server.requests[1];
  expect(stable.url).toBe('/v1beta/models/gemini-3.5-flash:generateContent');
  expect((stable.body.generationConfig as Record<string, unknown>)).not.toHaveProperty('thinkingConfig');
  expect((stable.body.generationConfig as Record<string, unknown>)).not.toHaveProperty('responseMimeType');

  await client.chat({
    provider: 'gemini', baseUrl: server.baseUrl, apiKey: 'sk-gemini-test', model: 'my-custom-gemini',
    messages: [{ role: 'user', content: 'hi' }], maxTokens: 512
  });
  expect((server.requests[2].body.generationConfig as Record<string, unknown>)).not.toHaveProperty('thinkingConfig');

  streaming = true;
  const deltas: string[] = [];
  const streamed = await client.streamChat({
    provider: 'gemini', baseUrl: server.baseUrl, apiKey: 'sk-gemini-test', model: 'gemini-3.8-flash',
    messages: [{ role: 'user', content: 'hi' }], maxTokens: 2048, responseFormatJson: true,
    onDelta: (text) => deltas.push(text)
  });
  expect(streamed.content).toBe('你好');
  expect(deltas).toEqual(['你', '好']);
  expect(streamed.usage).toEqual({ promptTokens: 8, completionTokens: 2, totalTokens: 10 });
  expect(server.requests[3].url).toBe('/models/gemini-3.8-flash:streamGenerateContent?alt=sse');
  expect((server.requests[3].body.generationConfig as Record<string, unknown>)).not.toHaveProperty('responseMimeType');

  streaming = false;
  const connected = await client.testConnection({ provider: 'gemini', baseUrl: server.baseUrl, apiKey: 'sk-gemini-test', model: 'gemini-3.8-flash' });
  expect(connected).toMatchObject({ ok: true, provider: 'gemini', message: '连接成功，Google Gemini 可正常响应。' });
  expect(server.requests[4].url).toBe('/models/gemini-3.8-flash:generateContent');
  expect((server.requests[4].body.generationConfig as Record<string, unknown>).maxOutputTokens).toBe(1024);
});

it('Gemini 流式取消与错误分类：密钥、额度、限流、模型、服务不可用、安全阻断与流内错误', async () => {
  let mode: 'ok' | 'slow' | 'blocked' | 'stream-error' | 'error' = 'ok';
  let failureStatus = 400;
  let failureBody: unknown = {};
  const server = await startServer((_request, res) => {
    if (mode === 'slow') {
      sseStart(res);
      sseData(res, { candidates: [{ content: { role: 'model', parts: [{ text: '部分' }] } }] });
      return;
    }
    if (mode === 'stream-error') {
      sseStart(res);
      sseData(res, { error: { code: 503, status: 'UNAVAILABLE', message: 'overloaded' } });
      res.end();
      return;
    }
    if (mode === 'blocked') { json(res, 200, { promptFeedback: { blockReason: 'SAFETY' } }); return; }
    if (mode === 'ok') { json(res, 200, JSON.parse(geminiMessage('OK'))); return; }
    json(res, failureStatus, failureBody);
  });
  const client = new AiClient();
  const requestBase = {
    provider: 'gemini' as const, baseUrl: server.baseUrl, apiKey: 'sk-gemini-test', model: 'gemini-3.8-flash',
    messages: [{ role: 'user' as const, content: 'hi' }], maxTokens: 64
  };

  mode = 'slow';
  const controller = new AbortController();
  const pending = client.streamChat({ ...requestBase, signal: controller.signal, onDelta: () => undefined }).catch((error) => error);
  setTimeout(() => controller.abort(), 40);
  const cancelled = await pending;
  expect(cancelled).toBeInstanceOf(AiRequestError);
  expect((cancelled as AiRequestError).category).toBe('cancelled');

  mode = 'stream-error';
  const streamError = await client.streamChat({ ...requestBase, onDelta: () => undefined }).catch((error) => error);
  expect(streamError).toBeInstanceOf(AiRequestError);
  expect((streamError as AiRequestError).category).toBe('network');

  const cases: Array<[number, string, string, string]> = [
    [400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', 'auth'],
    [403, 'PERMISSION_DENIED', 'Access denied', 'auth'],
    [429, 'RESOURCE_EXHAUSTED', 'Quota exceeded for billing', 'balance'],
    [429, 'RESOURCE_EXHAUSTED', 'Rate limit exceeded, too many requests', 'rate_limit'],
    [404, 'NOT_FOUND', 'models/gemini-missing is not found', 'model'],
    [503, 'UNAVAILABLE', 'The service is currently unavailable', 'network']
  ];
  for (const [status, apiStatus, message, category] of cases) {
    mode = 'error';
    failureStatus = status;
    failureBody = { error: { code: status, status: apiStatus, message } };
    const error = await client.chat(requestBase).catch((reason) => reason);
    expect(error, `${status} ${apiStatus}`).toBeInstanceOf(AiRequestError);
    expect((error as AiRequestError).category, `${status} ${apiStatus}`).toBe(category);
    expect((error as AiRequestError).message).not.toContain('sk-gemini-test');
  }

  mode = 'blocked';
  const blocked = await client.chat(requestBase).catch((reason) => reason);
  expect(blocked).toBeInstanceOf(AiRequestError);
  expect((blocked as AiRequestError).category).toBe('response');
});

it('AiConfigService 为 OpenAI / Anthropic / Gemini 分别保存配置与加密 Key，重启后测试连接仍走各自协议', async () => {
  const server = await startServer((request, res) => {
    if (request.url === '/chat/completions') { json(res, 200, JSON.parse(openAiCompletion('OK'))); return; }
    if (request.url === '/v1/messages') { json(res, 200, JSON.parse(anthropicMessage('OK'))); return; }
    if (request.url.startsWith('/models/')) { json(res, 200, JSON.parse(geminiMessage('OK'))); return; }
    json(res, 404, { error: { message: 'not found' } });
  });
  const root = await tempRoot();
  const gate = new WorkspaceMaintenanceGate();
  const cipher = fakeCipher();
  const config = new AiConfigService(root, gate, new AiClient(), cipher);
  await config.save({ provider: 'openai', baseUrl: server.baseUrl, model: 'gpt-6.2-sol', apiKey: 'sk-openai-config-key' });
  await config.save({ provider: 'anthropic', baseUrl: server.baseUrl, model: 'claude-sonnet-5-6', apiKey: 'sk-anthropic-config-key' });
  await config.save({ provider: 'gemini', baseUrl: server.baseUrl, model: 'gemini-3.8-flash', apiKey: 'sk-gemini-config-key' });

  const view = await config.getPublicConfig();
  expect(view.activeProvider).toBe('gemini');
  for (const provider of ['openai', 'anthropic', 'gemini'] as const) {
    expect(view.providers.find((item) => item.id === provider), provider).toMatchObject({ configured: true });
  }
  expect(view.providers.find((item) => item.id === 'qwen')).toMatchObject({ configured: false });

  const restarted = new AiConfigService(root, gate, new AiClient(), cipher);
  expect((await restarted.getPublicConfig()).activeProvider).toBe('gemini');
  expect(await restarted.readStoredApiKey('openai')).toBe('sk-openai-config-key');
  expect(await restarted.readStoredApiKey('anthropic')).toBe('sk-anthropic-config-key');
  expect(await restarted.readStoredApiKey('gemini')).toBe('sk-gemini-config-key');

  const before = server.requests.length;
  const openaiResult = await restarted.testConnection({ provider: 'openai', baseUrl: server.baseUrl, model: 'gpt-6.2-sol', apiKey: '' });
  expect(openaiResult).toMatchObject({ ok: true, provider: 'openai' });
  expect(server.requests[before].url).toBe('/chat/completions');
  expect(server.requests[before].headers.authorization).toBe('Bearer sk-openai-config-key');

  const anthropicResult = await restarted.testConnection({ provider: 'anthropic', baseUrl: server.baseUrl, model: 'claude-sonnet-5-6', apiKey: '' });
  expect(anthropicResult).toMatchObject({ ok: true, provider: 'anthropic' });
  expect(server.requests[before + 1].url).toBe('/v1/messages');
  expect(server.requests[before + 1].headers['x-api-key']).toBe('sk-anthropic-config-key');

  const geminiResult = await restarted.testConnection({ provider: 'gemini', baseUrl: server.baseUrl, model: 'gemini-3.8-flash', apiKey: '' });
  expect(geminiResult).toMatchObject({ ok: true, provider: 'gemini' });
  expect(server.requests[before + 2].url).toBe('/models/gemini-3.8-flash:generateContent');
  expect(server.requests[before + 2].headers['x-goog-api-key']).toBe('sk-gemini-config-key');

  const files = (await readdir(root)).sort();
  expect(files).toEqual(['ai-credentials.json', 'ai-providers.json']);
  for (const file of files) {
    const raw = await readFile(join(root, file), 'utf8');
    expect(raw).not.toContain('sk-openai-config-key');
    expect(raw).not.toContain('sk-anthropic-config-key');
    expect(raw).not.toContain('sk-gemini-config-key');
  }
});
