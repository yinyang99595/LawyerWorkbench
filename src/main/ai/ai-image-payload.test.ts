import { describe, expect, it, vi } from 'vitest';
import type { ChatRequestOptions } from './ai-errors';
import { OpenAiCompatibleClient } from './openai-compatible-client';
import { buildAnthropicRequestBody } from './anthropic-client';
import { buildGeminiRequestBody } from './gemini-client';

const IMAGE = { mediaType: 'image/png' as const, dataBase64: 'iVBORw0KGgo=' };
const MESSAGES: ChatRequestOptions['messages'] = [
  { role: 'system', content: '系统规则' },
  { role: 'user', content: '第一问' },
  { role: 'assistant', content: '第一答' },
  { role: 'user', content: '请看图' }
];

function base(overrides: Partial<ChatRequestOptions> = {}): ChatRequestOptions {
  return {
    provider: 'deepseek',
    baseUrl: 'https://api.example.test/v1',
    apiKey: 'sk-test-key',
    model: 'deepseek-flash',
    messages: MESSAGES,
    maxTokens: 128,
    ...overrides
  };
}

describe('图片输入协议负载', () => {
  it('OpenAI 兼容：仅最后一条 user 变成 text + image_url 多模态数组，无图时保持字符串形态', async () => {
    let capturedBody: Record<string, unknown> | undefined;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const sse = 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    });
    const client = new OpenAiCompatibleClient(fetchImpl as unknown as typeof fetch);
    await client.streamChat({ ...base({ images: [IMAGE] }), onDelta: () => undefined });
    const messages = capturedBody?.messages as Array<{ role: string; content: unknown }>;
    expect(messages[0]).toEqual({ role: 'system', content: '系统规则' });
    expect(messages[1]).toEqual({ role: 'user', content: '第一问' });
    expect(messages[2]).toEqual({ role: 'assistant', content: '第一答' });
    expect(messages[3]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: '请看图' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }
      ]
    });

    await client.streamChat({ ...base(), onDelta: () => undefined });
    const plain = capturedBody?.messages as Array<{ role: string; content: unknown }>;
    expect(plain[3]).toEqual({ role: 'user', content: '请看图' });

    // OpenAI 官方 system -> developer，且只影响协议角色，不影响图片位置。
    await client.streamChat({ ...base({ provider: 'openai', model: 'gpt-6.2-sol', images: [IMAGE] }), onDelta: () => undefined });
    const openai = capturedBody?.messages as Array<{ role: string; content: unknown }>;
    expect(openai[0]).toEqual({ role: 'developer', content: '系统规则' });
    expect(Array.isArray(openai[3].content)).toBe(true);
  });

  it('Anthropic：最后一条 user 为 image 内容块在前、text 在后，无图时保持字符串', () => {
    const withImage = buildAnthropicRequestBody(base({ provider: 'anthropic', model: 'claude-sonnet-5-6', images: [IMAGE] }), false);
    const messages = withImage.messages as Array<{ role: string; content: unknown }>;
    expect(withImage.system).toBe('系统规则');
    expect(messages).toHaveLength(3);
    expect(messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
        { type: 'text', text: '请看图' }
      ]
    });
    const plain = buildAnthropicRequestBody(base({ provider: 'anthropic', model: 'claude-sonnet-5-6' }), false);
    expect((plain.messages as Array<{ content: unknown }>)[2].content).toBe('请看图');
  });

  it('Gemini：最后一条 user 的 parts 先 inlineData 后 text，无图时保持字符串', () => {
    const withImage = buildGeminiRequestBody(base({ provider: 'gemini', model: 'gemini-3.8-flash', images: [IMAGE, { mediaType: 'image/jpeg', dataBase64: '/9j/4A==' }] }), false);
    const contents = withImage.contents as Array<{ role: string; parts: unknown[] }>;
    expect(contents[contents.length - 1].parts).toEqual([
      { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
      { inlineData: { mimeType: 'image/jpeg', data: '/9j/4A==' } },
      { text: '请看图' }
    ]);
    const plain = buildGeminiRequestBody(base({ provider: 'gemini', model: 'gemini-3.8-flash' }), false);
    const plainParts = (plain.contents as Array<{ parts: Array<{ text?: string }> }>).at(-1)?.parts ?? [];
    expect(plainParts).toEqual([{ text: '请看图' }]);
  });
});
