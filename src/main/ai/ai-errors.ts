import {
  getAiProviderProfile,
  type AiConnectionTestResult,
  type AiErrorCategory,
  type AiImageInput,
  type AiProviderId
} from '../../shared/ai';

export type FetchLike = typeof globalThis.fetch;

export interface ChatMessage { role: 'system' | 'user'; content: string; }

export interface ChatRequestOptions {
  /** 缺省为 deepseek，兼容旧调用；新调用必须显式传入当前生效厂商。 */
  provider?: AiProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  /** 本次随最后一条用户消息发送的图片；只存在于主进程内存与当前请求，不写日志或数据库。 */
  images?: AiImageInput[];
  maxTokens: number;
  responseFormatJson?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ChatResult {
  content: string;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}

/** 所有协议适配器共用的结构化错误；category 与 UI 错误分类一一对应。 */
export class AiRequestError extends Error {
  public constructor(public readonly category: AiErrorCategory, message: string) {
    super(message);
    this.name = 'AiRequestError';
  }
}

/** 连接测试只发送这一段固定短文本，不携带任何案件内容。 */
export const CONNECTION_TEST_PROMPT = '请只回复 OK';
export const DEFAULT_TIMEOUT_MS = 120_000;
export const CONNECTION_TEST_TIMEOUT_MS = 15_000;

export interface AiClientLike {
  testConnection(config: { provider?: AiProviderId; baseUrl: string; apiKey: string; model: string }): Promise<AiConnectionTestResult>;
  chat(options: ChatRequestOptions): Promise<ChatResult>;
  streamChat(options: ChatRequestOptions & { onDelta: (text: string) => void }): Promise<ChatResult>;
}

export function providerDisplayName(provider: AiProviderId): string {
  return getAiProviderProfile(provider).displayName;
}

export interface RequestLifecycle {
  signal: AbortSignal;
  didTimeout(): boolean;
  cleanup(): void;
}

/** 把用户取消与请求超时映射到同一个 AbortSignal，并保留超时标记用于错误分类。 */
export function createRequestLifecycle(userSignal: AbortSignal | undefined, timeoutMs: number): RequestLifecycle {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  if (userSignal?.aborted) controller.abort();
  else userSignal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      userSignal?.removeEventListener('abort', onAbort);
    }
  };
}

/** 网络请求 / 读取响应体失败时的统一分类：用户取消优先于超时，超时优先于网络错误。 */
export function mapTransportError(name: string, lifecycle: RequestLifecycle, userSignal: AbortSignal | undefined, streaming = false): AiRequestError {
  if (userSignal?.aborted) return new AiRequestError('cancelled', '已停止生成，选择已保留。');
  if (lifecycle.didTimeout()) return new AiRequestError('network', `连接 ${name} 超时（网络问题）。请检查网络或 API 地址。`);
  return new AiRequestError('network', streaming
    ? `${name} 流式响应中断（网络问题）。请稍后重试。`
    : `无法连接 ${name} 服务（网络问题）。请检查网络或 API 地址。`);
}

/** 连接测试共用实现：只发送固定短文本并检查非空响应。 */
export async function runConnectionTest(provider: AiProviderId, request: () => Promise<ChatResult>): Promise<AiConnectionTestResult> {
  const name = providerDisplayName(provider);
  try {
    const result = await request();
    if (!result.content.trim()) throw new AiRequestError('response', `${name} 返回了空响应，请稍后重试。`);
    return { ok: true, provider, message: `连接成功，${name} 可正常响应。` };
  } catch (error) {
    if (error instanceof AiRequestError) return { ok: false, provider, category: error.category, message: error.message };
    return { ok: false, provider, category: 'network', message: `无法连接 ${name} 服务（网络问题）。请检查网络或 API 地址。` };
  }
}

export function totalUsage(promptTokens: number | undefined, completionTokens: number | undefined): ChatResult['usage'] {
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  return {
    promptTokens,
    completionTokens,
    totalTokens: (promptTokens ?? 0) + (completionTokens ?? 0)
  };
}
