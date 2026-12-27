import {
  chatCompletionsEndpoint,
  type AiConnectionTestResult,
  type AiErrorCategory,
  type DeepSeekModel
} from '../../shared/ai';

export type FetchLike = typeof globalThis.fetch;

export interface ChatMessage { role: 'system' | 'user'; content: string; }
export interface ChatRequestOptions {
  baseUrl: string;
  apiKey: string;
  model: DeepSeekModel;
  messages: ChatMessage[];
  maxTokens: number;
  responseFormatJson?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}
export interface ChatResult {
  content: string;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}

export class AiRequestError extends Error {
  public constructor(public readonly category: AiErrorCategory, message: string) {
    super(message);
    this.name = 'AiRequestError';
  }
}

/** 连接测试只发送这一段固定短文本，不携带任何案件内容。 */
export const CONNECTION_TEST_PROMPT = '请只回复 OK';

export class DeepSeekClient {
  public constructor(private readonly fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)) {}

  public async testConnection(config: { baseUrl: string; apiKey: string; model: DeepSeekModel }): Promise<AiConnectionTestResult> {
    try {
      const result = await this.chat({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: config.model,
        messages: [{ role: 'user', content: CONNECTION_TEST_PROMPT }],
        maxTokens: 8,
        timeoutMs: 15000
      });
      if (!result.content.trim()) throw new AiRequestError('response', 'DeepSeek 返回了空响应，请稍后重试。');
      return { ok: true, message: '连接成功，DeepSeek 可正常响应。' };
    } catch (error) {
      if (error instanceof AiRequestError) return { ok: false, category: error.category, message: error.message };
      return { ok: false, category: 'network', message: '无法连接 DeepSeek 服务（网络问题）。请检查网络或 API 地址。' };
    }
  }

  public async streamChat(options: ChatRequestOptions & { onDelta: (text: string) => void }): Promise<ChatResult> {
    const endpoint = chatCompletionsEndpoint(options.baseUrl);
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs ?? 120000);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${options.apiKey}` },
          body: JSON.stringify({
            model: options.model,
            messages: options.messages,
            thinking: { type: 'disabled' },
            max_tokens: options.maxTokens,
            stream: true
          }),
          signal: controller.signal
        });
      } catch {
        if (options.signal?.aborted) throw new AiRequestError('cancelled', '已停止生成，选择已保留。');
        if (timedOut) throw new AiRequestError('network', '连接 DeepSeek 超时（网络问题）。请检查网络或 API 地址。');
        throw new AiRequestError('network', '无法连接 DeepSeek 服务（网络问题）。请检查网络或 API 地址。');
      }
      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        throw classifyHttpError(response.status, raw);
      }
      if (!response.body) throw new AiRequestError('response', 'DeepSeek 未返回流式响应体，请稍后重试。');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let finishReason: string | undefined;
      let usage: ChatResult['usage'];
      let done = false;
      const handleLine = (rawLine: string) => {
        const line = rawLine.replace(/\r$/, '');
        if (!line.startsWith('data:')) return;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') {
          done = true;
          return;
        }
        let parsed: unknown;
        try { parsed = JSON.parse(payload); } catch { throw new AiRequestError('response', 'DeepSeek 返回了无法解析的流式数据，请稍后重试。'); }
        const data = parsed as {
          choices?: Array<{ delta?: { content?: unknown }; finish_reason?: unknown }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        const choice = data.choices?.[0];
        if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason;
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          content += delta;
          options.onDelta(delta);
        }
        if (data.usage) {
          usage = {
            promptTokens: data.usage.prompt_tokens,
            completionTokens: data.usage.completion_tokens,
            totalTokens: data.usage.total_tokens
          };
        }
      };
      try {
        while (!done) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            handleLine(line);
            if (done) break;
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleLine(buffer);
      } catch (error) {
        if (error instanceof AiRequestError) throw error;
        if (options.signal?.aborted) throw new AiRequestError('cancelled', '已停止生成，选择已保留。');
        if (timedOut) throw new AiRequestError('network', '连接 DeepSeek 超时（网络问题）。请检查网络或 API 地址。');
        throw new AiRequestError('network', 'DeepSeek 流式响应中断（网络问题）。请稍后重试。');
      } finally {
        try { await reader.cancel(); } catch { /* 已结束或已取消。 */ }
      }
      if (finishReason === 'length') throw new AiRequestError('response', '生成内容被截断，请减少所选材料后重试。');
      if (!content.trim()) throw new AiRequestError('response', 'DeepSeek 返回了空响应，请稍后重试。');
      return { content, usage };
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  public async chat(options: ChatRequestOptions): Promise<ChatResult> {
    const endpoint = chatCompletionsEndpoint(options.baseUrl);
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs ?? 120000);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options.apiKey}` },
          body: JSON.stringify({
            model: options.model,
            messages: options.messages,
            thinking: { type: 'disabled' },
            max_tokens: options.maxTokens,
            stream: false,
            ...(options.responseFormatJson ? { response_format: { type: 'json_object' } } : {})
          }),
          signal: controller.signal
        });
      } catch {
        if (options.signal?.aborted) throw new AiRequestError('cancelled', '已停止生成，选择已保留。');
        if (timedOut) throw new AiRequestError('network', '连接 DeepSeek 超时（网络问题）。请检查网络或 API 地址。');
        throw new AiRequestError('network', '无法连接 DeepSeek 服务（网络问题）。请检查网络或 API 地址。');
      }
      const raw = await response.text().catch(() => '');
      if (!response.ok) throw classifyHttpError(response.status, raw);
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new AiRequestError('response', 'DeepSeek 返回了无法解析的响应，请稍后重试。'); }
      const data = parsed as {
        choices?: Array<{ finish_reason?: string; message?: { content?: unknown } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const choice = data.choices?.[0];
      if (choice?.finish_reason === 'length') throw new AiRequestError('response', '生成内容被截断，请减少所选材料后重试。');
      const content = choice?.message?.content;
      if (typeof content !== 'string') throw new AiRequestError('response', 'DeepSeek 返回内容结构异常，请稍后重试。');
      return {
        content,
        usage: data.usage ? {
          promptTokens: data.usage.prompt_tokens,
          completionTokens: data.usage.completion_tokens,
          totalTokens: data.usage.total_tokens
        } : undefined
      };
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }
}

function classifyHttpError(status: number, body: string): AiRequestError {
  let code = '';
  let message = '';
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown; message?: unknown; type?: unknown }; code?: unknown; message?: unknown };
    code = String(parsed.error?.code ?? parsed.code ?? '');
    message = String(parsed.error?.message ?? parsed.message ?? '');
  } catch { /* 忽略非 JSON 错误体，只按状态码归类。 */ }
  const combined = `${code} ${message}`.toLowerCase();
  if (status === 401 || status === 403 || combined.includes('invalid_api_key') || combined.includes('authentication') || combined.includes('unauthorized')) {
    return new AiRequestError('auth', 'API Key 无效或没有权限（密钥问题）。请核对后重新填写并保存。');
  }
  if (status === 402 || combined.includes('insufficient') || combined.includes('balance')) {
    return new AiRequestError('balance', 'DeepSeek 账户余额不足（余额问题）。请充值后重试。');
  }
  if (status === 404 || combined.includes('model_not_found') || (combined.includes('model') && (status === 400 || status === 422))) {
    return new AiRequestError('model', '所选模型不可用或名称无效（模型问题）。请重新选择模型。');
  }
  if (status === 429 || combined.includes('rate_limit') || combined.includes('rate limit')) {
    return new AiRequestError('rate_limit', '请求过于频繁（限流）。请稍后重试。');
  }
  if (status >= 500) return new AiRequestError('network', 'DeepSeek 服务暂时不可用（网络或服务问题）。请稍后重试。');
  return new AiRequestError('response', 'DeepSeek 拒绝了请求，请检查模型与 API 地址后重试。');
}