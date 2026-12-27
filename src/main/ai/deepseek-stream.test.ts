import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { AiRequestError, DeepSeekClient } from './deepseek-client';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); })));
});

async function startServer(handler: (req: IncomingMessage, res: ServerResponse, body: string) => void): Promise<string> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => handler(req, res, Buffer.concat(chunks).toString('utf8')));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test-server');
  return `http://127.0.0.1:${address.port}`;
}

describe('DeepSeekClient.streamChat', () => {
  it('解析 SSE 增量并按 [DONE] 结束，发送 stream=true 与禁用思考参数', async () => {
    let received: Record<string, unknown> = {};
    const baseUrl = await startServer((_req, res, body) => {
      received = JSON.parse(body) as Record<string, unknown>;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '材料甲记载 ' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '5 月 8 日交付 [S1]。' }, finish_reason: 'stop' }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
    const deltas: string[] = [];
    const result = await new DeepSeekClient().streamChat({
      baseUrl, apiKey: 'sk-test-key', model: 'deepseek-flash', messages: [{ role: 'user', content: '测试' }], maxTokens: 100,
      onDelta: (text) => deltas.push(text)
    });
    expect(deltas).toEqual(['材料甲记载 ', '5 月 8 日交付 [S1]。']);
    expect(result.content).toBe('材料甲记载 5 月 8 日交付 [S1]。');
    expect(received.stream).toBe(true);
    expect(received.thinking).toEqual({ type: 'disabled' });
    expect(received.model).toBe('deepseek-flash');
  });

  it('中断生成归类为 cancelled，HTTP 错误按密钥/余额/模型/限流/网络区分', async () => {
    const slowBase = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '部分内容' } }] })}\n\n`);
      const timer = setInterval(() => res.write(': keep-alive\n\n'), 50);
      res.on('close', () => clearInterval(timer));
    });
    const controller = new AbortController();
    const client = new DeepSeekClient();
    const streamPromise = client.streamChat({
      baseUrl: slowBase, apiKey: 'sk-test-key', model: 'deepseek-flash', messages: [{ role: 'user', content: '测试' }], maxTokens: 100,
      signal: controller.signal, onDelta: () => controller.abort()
    });
    await expect(streamPromise).rejects.toMatchObject({ name: 'AiRequestError', category: 'cancelled' });

    const cases: Array<[number, string, string]> = [
      [401, '{"error":{"code":"invalid_api_key"}}', 'auth'],
      [402, '{"error":{"message":"Insufficient Balance"}}', 'balance'],
      [404, '{"error":{"code":"model_not_found"}}', 'model'],
      [429, '{"error":{"code":"rate_limit"}}', 'rate_limit'],
      [503, 'busy', 'network']
    ];
    for (const [status, body, category] of cases) {
      const baseUrl = await startServer((_req, res) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body); });
      await expect(client.streamChat({ baseUrl, apiKey: 'sk-test-key', model: 'deepseek-flash', messages: [{ role: 'user', content: '测试' }], maxTokens: 10, onDelta: () => undefined }))
        .rejects.toSatisfy((error: unknown) => error instanceof AiRequestError && error.category === category);
    }
  });
});