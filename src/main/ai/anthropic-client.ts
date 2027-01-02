import {
  resolveModelOption,
  type AiConnectionTestResult,
  type AiProviderId
} from '../../shared/ai';
import {
  AiRequestError,
  CONNECTION_TEST_PROMPT,
  CONNECTION_TEST_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  createRequestLifecycle,
  mapTransportError,
  providerDisplayName,
  runConnectionTest,
  totalUsage,
  type ChatRequestOptions,
  type ChatResult,
  type FetchLike,
  type RequestLifecycle
} from './ai-errors';

/** 官方 Messages API 版本头；核对日期 2026-12-31，来源：Claude Platform Docs「使用 Messages API」。 */
export const ANTHROPIC_API_VERSION = '2026-10-21';

/** base 为 https://api.anthropic.com/v1 时得到 .../v1/messages；缺少 /v1 时补齐。 */
export function anthropicMessagesEndpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '').replace(/\/messages$/i, '');
  return /\/v1$/i.test(base) ? `${base}/messages` : `${base}/v1/messages`;
}

/**
 * Anthropic 原生 Messages API 适配器。
 * - system 是顶层字段，不放进 messages；
 * - 只消费 text 块/ text_delta，思考块不进入回答或日志；
 * - 思考始终开启的模型只降低 effort，绝不发送其会拒绝的 thinking.disabled。
 */
export class AnthropicClient {
  public constructor(private readonly fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)) {}

  public async testConnection(config: { provider?: AiProviderId; baseUrl: string; apiKey: string; model: string }): Promise<AiConnectionTestResult> {
    const provider = config.provider ?? 'anthropic';
    return runConnectionTest(provider, () => this.chat({
      provider,
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      model: config.model,
      messages: [{ role: 'user', content: CONNECTION_TEST_PROMPT }],
      maxTokens: 1024,
      timeoutMs: CONNECTION_TEST_TIMEOUT_MS
    }));
  }

  public async chat(options: ChatRequestOptions): Promise<ChatResult> {
    const provider = options.provider ?? 'anthropic';
    const name = providerDisplayName(provider);
    const lifecycle = createRequestLifecycle(options.signal, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await this.send(options, false, lifecycle, name);
      let raw: string;
      try {
        raw = await response.text();
      } catch {
        throw mapTransportError(name, lifecycle, options.signal);
      }
      if (!response.ok) throw classifyAnthropicHttpError(response.status, raw, name);
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new AiRequestError('response', `${name} 返回了无法解析的响应，请稍后重试。`); }
      const data = parsed as AnthropicMessageResponse;
      const stopError = classifyStopReason(data.stop_reason, name);
      if (stopError) throw stopError;
      const content = extractAnthropicText(data);
      if (!content.trim()) throw new AiRequestError('response', `${name} 返回了空响应，请稍后重试。`);
      return {
        content,
        usage: totalUsage(data.usage?.input_tokens, data.usage?.output_tokens)
      };
    } finally {
      lifecycle.cleanup();
    }
  }

  public async streamChat(options: ChatRequestOptions & { onDelta: (text: string) => void }): Promise<ChatResult> {
    const provider = options.provider ?? 'anthropic';
    const name = providerDisplayName(provider);
    const lifecycle = createRequestLifecycle(options.signal, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await this.send(options, true, lifecycle, name);
      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        throw classifyAnthropicHttpError(response.status, raw, name);
      }
      if (!response.body) throw new AiRequestError('response', `${name} 未返回流式响应体，请稍后重试。`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let finishReason: string | undefined;
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;
      let sawMessageStop = false;
      const handleLine = (rawLine: string): void => {
        const line = rawLine.replace(/\r$/, '');
        if (!line.startsWith('data:')) return;
        const payload = line.slice(5).trim();
        if (!payload) return;
        let event: AnthropicStreamEvent;
        try { event = JSON.parse(payload) as AnthropicStreamEvent; } catch {
          throw new AiRequestError('response', `${name} 返回了无法解析的流式数据，请稍后重试。`);
        }
        if (event.type === 'error') {
          throw classifyAnthropicFailure(0, String(event.error?.type ?? ''), String(event.error?.message ?? ''), '', name);
        }
        if (event.type === 'message_start') {
          if (typeof event.message?.usage?.input_tokens === 'number') promptTokens = event.message.usage.input_tokens;
          return;
        }
        if (event.type === 'content_block_delta') {
          const delta = event.delta;
          if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
            content += delta.text;
            options.onDelta(delta.text);
          }
          return;
        }
        if (event.type === 'message_delta') {
          if (typeof event.delta?.stop_reason === 'string') finishReason = event.delta.stop_reason;
          if (typeof event.usage?.output_tokens === 'number') completionTokens = event.usage.output_tokens;
          return;
        }
        if (event.type === 'message_stop') sawMessageStop = true;
      };
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            handleLine(line);
            if (sawMessageStop) break;
          }
          if (sawMessageStop) break;
        }
        buffer += decoder.decode();
        if (!sawMessageStop && buffer.trim()) handleLine(buffer);
      } catch (error) {
        if (error instanceof AiRequestError) throw error;
        throw mapTransportError(name, lifecycle, options.signal, true);
      } finally {
        try { await reader.cancel(); } catch { /* 已结束或已取消。 */ }
      }
      const stopError = classifyStopReason(finishReason, name);
      if (stopError) throw stopError;
      if (!sawMessageStop && finishReason === undefined) {
        throw new AiRequestError('network', `${name} 流式响应中断（网络问题）。请稍后重试。`);
      }
      if (!content.trim()) throw new AiRequestError('response', `${name} 返回了空响应，请稍后重试。`);
      return { content, usage: totalUsage(promptTokens, completionTokens) };
    } finally {
      lifecycle.cleanup();
    }
  }

  private async send(options: ChatRequestOptions, stream: boolean, lifecycle: RequestLifecycle, name: string): Promise<Response> {
    const endpoint = anthropicMessagesEndpoint(options.baseUrl);
    try {
      return await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: stream ? 'text/event-stream' : 'application/json',
          'x-api-key': options.apiKey,
          'anthropic-version': ANTHROPIC_API_VERSION
        },
        body: JSON.stringify(buildAnthropicRequestBody(options, stream)),
        signal: lifecycle.signal
      });
    } catch {
      throw mapTransportError(name, lifecycle, options.signal, stream);
    }
  }
}

export function buildAnthropicRequestBody(options: ChatRequestOptions, stream: boolean): Record<string, unknown> {
  const provider = options.provider ?? 'anthropic';
  const capability = resolveModelOption(provider, options.model);
  const system = options.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n');
  const images = options.images ?? [];
  const nonSystem = options.messages.filter((message) => message.role !== 'system');
  let lastUserIndex = -1;
  nonSystem.forEach((message, index) => { if (message.role === 'user') lastUserIndex = index; });
  const messages = nonSystem.map((message, index) => {
    if (images.length > 0 && index === lastUserIndex) {
      // Anthropic Messages API：图片以 base64 source 内容块随最后一条用户消息发送；按官方建议先图后文。
      return {
        role: 'user',
        content: [
          ...images.map((image) => ({
            type: 'image',
            source: { type: 'base64', media_type: image.mediaType, data: image.dataBase64 }
          })),
          { type: 'text', text: message.content }
        ]
      };
    }
    return { role: 'user', content: message.content };
  });
  const body: Record<string, unknown> = {
    model: options.model,
    // 思考始终开启的模型，思考 token 也计入 max_tokens；给摘要等任务留出足够余量。
    max_tokens: capability.thinkingAlwaysOn ? Math.max(options.maxTokens, 4096) : options.maxTokens,
    messages,
    stream
  };
  if (system) body.system = system;
  if (capability.supportsThinkingDisabled) body.thinking = { type: 'disabled' };
  if (capability.supportsThinkingDisabled || capability.thinkingAlwaysOn) body.output_config = { effort: 'low' };
  return body;
}

interface AnthropicMessageResponse {
  content?: Array<{ type?: unknown; text?: unknown }>;
  stop_reason?: string | null;
  usage?: { input_tokens?: number; output_tokens?: number };
}

interface AnthropicStreamEvent {
  type?: string;
  message?: { usage?: { input_tokens?: number; output_tokens?: number } };
  delta?: { type?: string; text?: unknown; stop_reason?: string | null };
  usage?: { output_tokens?: number };
  error?: { type?: unknown; message?: unknown };
}

/** 只拼接 type=text 的块，忽略 thinking / redacted_thinking。 */
function extractAnthropicText(data: AnthropicMessageResponse): string {
  if (!Array.isArray(data.content)) return '';
  return data.content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('');
}

function classifyStopReason(stopReason: string | null | undefined, name: string): AiRequestError | undefined {
  if (stopReason === 'max_tokens') return new AiRequestError('response', '生成内容被截断，请减少所选材料后重试。');
  if (stopReason === 'refusal') return new AiRequestError('response', `${name} 拒绝了本次请求，请调整输入后重试。`);
  return undefined;
}

function classifyAnthropicHttpError(status: number, body: string, name: string): AiRequestError {
  let type = '';
  let message = '';
  let errorCode = '';
  try {
    const parsed = JSON.parse(body) as { error?: { type?: unknown; message?: unknown; details?: { error_code?: unknown } } };
    type = String(parsed.error?.type ?? '');
    message = String(parsed.error?.message ?? '');
    errorCode = String(parsed.error?.details?.error_code ?? '');
  } catch { /* 忽略非 JSON 错误体，只按状态码归类。 */ }
  return classifyAnthropicFailure(status, type, message, errorCode, name);
}

/** HTTP 错误与流内 error 事件共用同一分类。 */
function classifyAnthropicFailure(status: number, type: string, message: string, errorCode: string, name: string): AiRequestError {
  const combined = `${type} ${message} ${errorCode}`.toLowerCase();
  if (status === 401 || status === 403 || type === 'authentication_error' || type === 'permission_error') {
    return new AiRequestError('auth', 'API Key 无效或没有权限（密钥问题）。请核对后重新填写并保存。');
  }
  const balanceSignal = status === 402
    || type === 'billing_error'
    || errorCode === 'enforced_spend_limit_reached'
    || /credit balance|usage limit|spend limit|billing|insufficient/.test(combined);
  if (balanceSignal) {
    return new AiRequestError('balance', `${name} 账户余额或额度不足（余额问题）。请充值或检查额度后重试。`);
  }
  if (type === 'not_found_error' || /model/.test(combined) && (status === 400 || status === 404)) {
    if (/model/.test(combined)) return new AiRequestError('model', '所选模型不可用或名称无效（模型问题）。请重新选择模型。');
    return new AiRequestError('response', `${name} 拒绝了请求，请检查模型与 API 地址后重试。`);
  }
  if (status === 429 || type === 'rate_limit_error') {
    return new AiRequestError('rate_limit', '请求过于频繁（限流）。请稍后重试。');
  }
  if (status === 529 || status >= 500 || type === 'overloaded_error' || type === 'api_error' || type === 'timeout_error') {
    return new AiRequestError('network', `${name} 服务暂时不可用（网络或服务问题）。请稍后重试。`);
  }
  return new AiRequestError('response', `${name} 拒绝了请求，请检查模型与 API 地址后重试。`);
}
