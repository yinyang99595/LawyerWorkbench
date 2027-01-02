import { resolveModelOption, type AiConnectionTestResult, type AiProviderId } from '../../shared/ai';
import {
  AiRequestError,
  CONNECTION_TEST_PROMPT,
  CONNECTION_TEST_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  createRequestLifecycle,
  mapTransportError,
  providerDisplayName,
  runConnectionTest,
  type ChatRequestOptions,
  type ChatResult,
  type FetchLike,
  type RequestLifecycle
} from './ai-errors';

/** base 为 https://generativelanguage.googleapis.com/v1beta 时得到 .../v1beta/models/{model}:generateContent。 */
export function geminiEndpoint(baseUrl: string, model: string, stream: boolean): string {
  const root = baseUrl.replace(/\/+$/, '').replace(/\/models$/i, '');
  const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  return `${root}/models/${encodeURIComponent(model)}:${method}`;
}

/**
 * Google Gemini 原生 generateContent 适配器。
 * - 鉴权使用 x-goog-api-key 请求头，不把 Key 放进 URL；
 * - system 走 systemInstruction；contents 只含 user；
 * - 只拼接 thought !== true 的 text part，思考内容不进入回答；
 * - 仅 Gemini 3 系列按 profile 声明发送 thinkingLevel=LOW，未知/自定义模型不发送。
 */
export class GeminiClient {
  public constructor(private readonly fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)) {}

  public async testConnection(config: { provider?: AiProviderId; baseUrl: string; apiKey: string; model: string }): Promise<AiConnectionTestResult> {
    const provider = config.provider ?? 'gemini';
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
    const provider = options.provider ?? 'gemini';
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
      if (!response.ok) throw classifyGeminiHttpError(response.status, raw, name);
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new AiRequestError('response', `${name} 返回了无法解析的响应，请稍后重试。`); }
      const data = parsed as GeminiResponse;
      const stopError = classifyGeminiFinish(data, name);
      if (stopError) throw stopError;
      const content = extractGeminiText(data);
      if (!content.trim()) throw new AiRequestError('response', `${name} 返回了空响应，请稍后重试。`);
      return { content, usage: geminiUsage(data) };
    } finally {
      lifecycle.cleanup();
    }
  }

  public async streamChat(options: ChatRequestOptions & { onDelta: (text: string) => void }): Promise<ChatResult> {
    const provider = options.provider ?? 'gemini';
    const name = providerDisplayName(provider);
    const lifecycle = createRequestLifecycle(options.signal, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await this.send(options, true, lifecycle, name);
      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        throw classifyGeminiHttpError(response.status, raw, name);
      }
      if (!response.body) throw new AiRequestError('response', `${name} 未返回流式响应体，请稍后重试。`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let finishReason: string | undefined;
      let last: GeminiResponse | undefined;
      let sawEvent = false;
      const handleLine = (rawLine: string): void => {
        const line = rawLine.replace(/\r$/, '');
        if (!line.startsWith('data:')) return;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        let data: GeminiResponse;
        try { data = JSON.parse(payload) as GeminiResponse; } catch {
          throw new AiRequestError('response', `${name} 返回了无法解析的流式数据，请稍后重试。`);
        }
        sawEvent = true;
        if (data.error) throw classifyGeminiErrorBody(data.error, name);
        last = data;
        const candidate = data.candidates?.[0];
        if (typeof candidate?.finishReason === 'string') finishReason = candidate.finishReason;
        const text = extractGeminiText(data);
        if (text.length > 0) {
          content += text;
          options.onDelta(text);
        }
      };
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) handleLine(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleLine(buffer);
      } catch (error) {
        if (error instanceof AiRequestError) throw error;
        throw mapTransportError(name, lifecycle, options.signal, true);
      } finally {
        try { await reader.cancel(); } catch { /* 已结束或已取消。 */ }
      }
      if (!sawEvent) throw new AiRequestError('network', `${name} 流式响应中断（网络问题）。请稍后重试。`);
      const finalResponse: GeminiResponse = {
        ...last,
        candidates: finishReason ? [{ ...(last?.candidates?.[0] ?? {}), finishReason }] : last?.candidates
      };
      const stopError = classifyGeminiFinish(finalResponse, name);
      if (stopError) throw stopError;
      if (!content.trim()) throw new AiRequestError('response', `${name} 返回了空响应，请稍后重试。`);
      return { content, usage: last ? geminiUsage(last) : undefined };
    } finally {
      lifecycle.cleanup();
    }
  }

  private async send(options: ChatRequestOptions, stream: boolean, lifecycle: RequestLifecycle, name: string): Promise<Response> {
    const endpoint = geminiEndpoint(options.baseUrl, options.model, stream);
    try {
      return await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: stream ? 'text/event-stream' : 'application/json',
          'x-goog-api-key': options.apiKey
        },
        body: JSON.stringify(buildGeminiRequestBody(options, stream)),
        signal: lifecycle.signal
      });
    } catch {
      throw mapTransportError(name, lifecycle, options.signal, stream);
    }
  }
}

export function buildGeminiRequestBody(options: ChatRequestOptions, stream: boolean): Record<string, unknown> {
  const provider = options.provider ?? 'gemini';
  const capability = resolveModelOption(provider, options.model);
  const system = options.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n');
  const images = options.images ?? [];
  const nonSystem = options.messages.filter((message) => message.role !== 'system');
  let lastUserIndex = -1;
  nonSystem.forEach((message, index) => { if (message.role === 'user') lastUserIndex = index; });
  const contents = nonSystem.map((message, index) => {
    if (images.length > 0 && index === lastUserIndex) {
      // Gemini 原生 generateContent：图片以 inlineData（mimeType + base64）part 内联发送。
      return {
        role: 'user',
        parts: [
          ...images.map((image) => ({ inlineData: { mimeType: image.mediaType, data: image.dataBase64 } })),
          { text: message.content }
        ]
      };
    }
    return { role: 'user', parts: [{ text: message.content }] };
  });
  const generationConfig: Record<string, unknown> = { maxOutputTokens: options.maxTokens };
  if (!stream && options.responseFormatJson) generationConfig.responseMimeType = 'application/json';
  if (capability.supportsThinkingLevel) generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  const body: Record<string, unknown> = { contents, generationConfig };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  return body;
}

interface GeminiPart { text?: unknown; thought?: unknown; }
interface GeminiCandidate {
  content?: { parts?: GeminiPart[] };
  finishReason?: unknown;
}
interface GeminiResponse {
  candidates?: GeminiCandidate[];
  promptFeedback?: { blockReason?: unknown };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
    thoughtsTokenCount?: number;
  };
  error?: { code?: unknown; message?: unknown; status?: unknown };
}

/** 只拼接非 thought 的文本 part。 */
function extractGeminiText(data: GeminiResponse): string {
  const parts = data.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part) => part && part.thought !== true && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('');
}

function classifyGeminiFinish(data: GeminiResponse, name: string): AiRequestError | undefined {
  if (data.promptFeedback?.blockReason) {
    return new AiRequestError('response', `${name} 因安全策略未生成内容，请调整输入后重试。`);
  }
  const finishReason = typeof data.candidates?.[0]?.finishReason === 'string' ? data.candidates[0].finishReason : undefined;
  if (finishReason === 'MAX_TOKENS') return new AiRequestError('response', '生成内容被截断，请减少所选材料后重试。');
  if (finishReason && finishReason !== 'STOP' && extractGeminiText(data).trim() === '') {
    return new AiRequestError('response', `${name} 未完成生成（${finishReason}），请稍后重试。`);
  }
  return undefined;
}

function geminiUsage(data: GeminiResponse): ChatResult['usage'] {
  const usage = data.usageMetadata;
  if (!usage) return undefined;
  const promptTokens = typeof usage.promptTokenCount === 'number' ? usage.promptTokenCount : undefined;
  const completionTokens = typeof usage.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : undefined;
  const total = typeof usage.totalTokenCount === 'number'
    ? usage.totalTokenCount
    : (promptTokens ?? 0) + (completionTokens ?? 0) + (usage.thoughtsTokenCount ?? 0);
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  return { promptTokens, completionTokens, totalTokens: total };
}

function classifyGeminiHttpError(status: number, body: string, name: string): AiRequestError {
  let error: GeminiResponse['error'];
  try {
    const parsed = JSON.parse(body) as GeminiResponse;
    error = parsed.error;
  } catch { /* 忽略非 JSON 错误体，只按状态码归类。 */ }
  return classifyGeminiFailure(status, String(error?.status ?? ''), String(error?.message ?? ''), name);
}

function classifyGeminiErrorBody(error: NonNullable<GeminiResponse['error']>, name: string): AiRequestError {
  const code = typeof error.code === 'number' ? error.code : 0;
  return classifyGeminiFailure(code, String(error.status ?? ''), String(error.message ?? ''), name);
}

function classifyGeminiFailure(status: number, apiStatus: string, message: string, name: string): AiRequestError {
  const combined = `${apiStatus} ${message}`.toLowerCase();
  if (status === 401 || status === 403 || /api key not valid|api_key_invalid|permission_denied|invalid api key/.test(combined)) {
    return new AiRequestError('auth', 'API Key 无效或没有权限（密钥问题）。请核对后重新填写并保存。');
  }
  const balanceSignal = status === 402
    || /billing|credit|payment|insufficient/.test(combined)
    || (/quota/.test(combined) && !/rate limit|per minute|requests per/.test(combined));
  if (balanceSignal) {
    return new AiRequestError('balance', `${name} 账户余额或额度不足（余额问题）。请充值或检查额度后重试。`);
  }
  if (status === 404 || apiStatus === 'NOT_FOUND' || /model.*(not found|does not exist|is not supported)/.test(combined)) {
    return new AiRequestError('model', '所选模型不可用或名称无效（模型问题）。请重新选择模型。');
  }
  if (status === 429 || apiStatus === 'RESOURCE_EXHAUSTED' || /rate limit|too many requests/.test(combined)) {
    return new AiRequestError('rate_limit', '请求过于频繁（限流）。请稍后重试。');
  }
  if (status >= 500 || /unavailable|internal|deadline_exceeded|overloaded/.test(combined)) {
    return new AiRequestError('network', `${name} 服务暂时不可用（网络或服务问题）。请稍后重试。`);
  }
  return new AiRequestError('response', `${name} 拒绝了请求，请检查模型与 API 地址后重试。`);
}
