import {
  chatCompletionsEndpoint,
  getAiProviderProfile,
  resolveModelOption,
  type AiConnectionTestResult,
  type AiProviderId
} from '../../shared/ai';
import {
  AiRequestError,
  CONNECTION_TEST_PROMPT,
  CONNECTION_TEST_TIMEOUT_MS,
  runConnectionTest,
  type ChatMessage,
  type ChatRequestOptions,
  type ChatResult,
  type FetchLike
} from './ai-errors';

export { AiRequestError, CONNECTION_TEST_PROMPT };
export type { ChatMessage, ChatRequestOptions, ChatResult, FetchLike };

function providerName(provider: AiProviderId): string {
  return getAiProviderProfile(provider).displayName;
}

/**
 * 仅按 provider profile 决定请求字段：
 * - OpenAI 官方使用 max_completion_tokens / developer 角色 / reasoning_effort（按模型能力）；
 * - 其他 OpenAI 兼容厂商继续使用 max_tokens，且不发送不认识的 reasoning_effort；
 * - DeepSeek/Kimi 的 thinking 与支持厂商的 response_format 仅在 profile 声明时发送。
 */
function buildRequestBody(options: ChatRequestOptions, stream: boolean): Record<string, unknown> {
  const provider = options.provider ?? 'deepseek';
  const profile = getAiProviderProfile(provider);
  const capabilities = resolveModelOption(provider, options.model);
  const isOpenAi = profile.protocol === 'openai';
  const images = options.images ?? [];
  let lastUserIndex = -1;
  options.messages.forEach((message, index) => { if (message.role === 'user') lastUserIndex = index; });
  const messages = options.messages.map((message, index) => {
    const withImage = images.length > 0 && index === lastUserIndex && message.role === 'user';
    if (isOpenAi && message.role === 'system') return { role: 'developer', content: message.content };
    if (!withImage) return message;
    // OpenAI 兼容 Chat Completions 多模态消息：文本块 + image_url（data URL 内联 base64）。
    return {
      role: message.role,
      content: [
        { type: 'text', text: message.content },
        ...images.map((image) => ({ type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${image.dataBase64}` } }))
      ]
    };
  });
  return {
    model: options.model,
    messages,
    ...(isOpenAi ? { max_completion_tokens: options.maxTokens } : { max_tokens: options.maxTokens }),
    stream,
    ...(capabilities.supportsThinkingDisabled ? { thinking: { type: 'disabled' } } : {}),
    ...(isOpenAi && capabilities.supportsReasoningEffort ? { reasoning_effort: 'low' } : {}),
    ...(!stream && options.responseFormatJson && capabilities.supportsJsonObject
      ? { response_format: { type: 'json_object' } }
      : {})
  };
}

/**
 * 统一的 OpenAI 兼容协议适配器：baseUrl、鉴权、模型与专属参数全部由 provider profile 决定。
 * 不为单个厂商复制客户端。
 */
export class OpenAiCompatibleClient {
  public constructor(private readonly fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)) {}

  public async testConnection(config: { provider?: AiProviderId; baseUrl: string; apiKey: string; model: string }): Promise<AiConnectionTestResult> {
    const provider = config.provider ?? 'deepseek';
    return runConnectionTest(provider, () => this.chat({
        provider,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: config.model,
        messages: [{ role: 'user', content: CONNECTION_TEST_PROMPT }],
        // OpenAI 推理模型的推理 token 也计入上限，32 可能只够推理、不产出可见文本。
        maxTokens: provider === 'openai' ? 1024 : 32,
        timeoutMs: CONNECTION_TEST_TIMEOUT_MS
      }));
  }

  public async streamChat(options: ChatRequestOptions & { onDelta: (text: string) => void }): Promise<ChatResult> {
    const provider = options.provider ?? 'deepseek';
    const name = providerName(provider);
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
          body: JSON.stringify(buildRequestBody(options, true)),
          signal: controller.signal
        });
      } catch {
        if (options.signal?.aborted) throw new AiRequestError('cancelled', '已停止生成，选择已保留。');
        if (timedOut) throw new AiRequestError('network', `连接 ${name} 超时（网络问题）。请检查网络或 API 地址。`);
        throw new AiRequestError('network', `无法连接 ${name} 服务（网络问题）。请检查网络或 API 地址。`);
      }
      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        throw classifyHttpError(response.status, raw, name);
      }
      if (!response.body) throw new AiRequestError('response', `${name} 未返回流式响应体，请稍后重试。`);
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
        try { parsed = JSON.parse(payload); } catch { throw new AiRequestError('response', `${name} 返回了无法解析的流式数据，请稍后重试。`); }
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
        if (timedOut) throw new AiRequestError('network', `连接 ${name} 超时（网络问题）。请检查网络或 API 地址。`);
        throw new AiRequestError('network', `${name} 流式响应中断（网络问题）。请稍后重试。`);
      } finally {
        try { await reader.cancel(); } catch { /* 已结束或已取消。 */ }
      }
      if (finishReason === 'length') throw new AiRequestError('response', '生成内容被截断，请减少所选材料后重试。');
      if (!content.trim()) throw new AiRequestError('response', `${name} 返回了空响应，请稍后重试。`);
      return { content, usage };
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  public async chat(options: ChatRequestOptions): Promise<ChatResult> {
    const provider = options.provider ?? 'deepseek';
    const name = providerName(provider);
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
          body: JSON.stringify(buildRequestBody(options, false)),
          signal: controller.signal
        });
      } catch {
        if (options.signal?.aborted) throw new AiRequestError('cancelled', '已停止生成，选择已保留。');
        if (timedOut) throw new AiRequestError('network', `连接 ${name} 超时（网络问题）。请检查网络或 API 地址。`);
        throw new AiRequestError('network', `无法连接 ${name} 服务（网络问题）。请检查网络或 API 地址。`);
      }
      const raw = await response.text().catch(() => '');
      if (!response.ok) throw classifyHttpError(response.status, raw, name);
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new AiRequestError('response', `${name} 返回了无法解析的响应，请稍后重试。`); }
      const data = parsed as {
        choices?: Array<{ finish_reason?: string; message?: { content?: unknown } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const choice = data.choices?.[0];
      if (choice?.finish_reason === 'length') throw new AiRequestError('response', '生成内容被截断，请减少所选材料后重试。');
      const content = choice?.message?.content;
      if (typeof content !== 'string') throw new AiRequestError('response', `${name} 返回内容结构异常，请稍后重试。`);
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

function classifyHttpError(status: number, body: string, name: string): AiRequestError {
  let code = '';
  let message = '';
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown; message?: unknown; type?: unknown }; code?: unknown; message?: unknown };
    code = String(parsed.error?.code ?? parsed.code ?? '');
    message = String(parsed.error?.message ?? parsed.message ?? '');
  } catch { /* 忽略非 JSON 错误体，只按状态码归类。 */ }
  const combined = `${code} ${message}`.toLowerCase();
  if (status === 401 || status === 403 || combined.includes('invalid_api_key') || combined.includes('authentication') || combined.includes('unauthorized') || combined.includes('invalid_api_key')) {
    return new AiRequestError('auth', 'API Key 无效或没有权限（密钥问题）。请核对后重新填写并保存。');
  }
  const balanceSignal = status === 402
    || combined.includes('insufficient_balance')
    || combined.includes('insufficient_quota')
    || combined.includes('insufficient balance')
    || combined.includes('arrearage')
    || combined.includes('overdue')
    || combined.includes('balance')
    || combined.includes('quota exceeded')
    || combined.includes('exceeded_current_quota')
    || combined.includes('欠费')
    || combined.includes('余额')
    || /\b1113\b/.test(combined);
  if (balanceSignal && !(status === 429 && /rate[ _-]?limit/.test(combined) && !/quota|balance/.test(combined))) {
    return new AiRequestError('balance', `${name} 账户余额或额度不足（余额问题）。请充值或检查额度后重试。`);
  }
  if (status === 404 || combined.includes('model_not_found') || /\b1211\b/.test(combined) || combined.includes('model does not exist')
    || combined.includes('invalid model') || combined.includes('unknown model') || combined.includes('unsupported model')
    || (combined.includes('model') && (status === 400 || status === 422))) {
    return new AiRequestError('model', '所选模型不可用或名称无效（模型问题）。请重新选择模型。');
  }
  if (status === 429 || combined.includes('rate_limit') || combined.includes('rate limit') || combined.includes('too many requests')) {
    return new AiRequestError('rate_limit', '请求过于频繁（限流）。请稍后重试。');
  }
  if (status >= 500) return new AiRequestError('network', `${name} 服务暂时不可用（网络或服务问题）。请稍后重试。`);
  return new AiRequestError('response', `${name} 拒绝了请求，请检查模型与 API 地址后重试。`);
}
