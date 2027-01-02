import { getAiProviderProfile, type AiConnectionTestResult, type AiProviderId } from '../../shared/ai';
import { AnthropicClient } from './anthropic-client';
import { GeminiClient } from './gemini-client';
import { OpenAiCompatibleClient } from './openai-compatible-client';
import type { AiClientLike, ChatRequestOptions, ChatResult, FetchLike } from './ai-errors';

/**
 * 统一客户端门面：按 provider profile 的协议路由到适配器。
 * - openai / openai-compatible → OpenAiCompatibleClient（按 profile 区分官方参数）；
 * - anthropic → AnthropicClient（原生 Messages API）；
 * - gemini → GeminiClient（原生 generateContent / SSE）。
 * 业务服务只依赖本门面，不自行判断厂商 URL 或协议。
 */
export class AiClient implements AiClientLike {
  private readonly compatible: OpenAiCompatibleClient;
  private readonly anthropic: AnthropicClient;
  private readonly gemini: GeminiClient;

  public constructor(fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)) {
    this.compatible = new OpenAiCompatibleClient(fetchImpl);
    this.anthropic = new AnthropicClient(fetchImpl);
    this.gemini = new GeminiClient(fetchImpl);
  }

  public testConnection(config: { provider?: AiProviderId; baseUrl: string; apiKey: string; model: string }): Promise<AiConnectionTestResult> {
    return this.forProvider(config.provider ?? 'deepseek').testConnection(config);
  }

  public chat(options: ChatRequestOptions): Promise<ChatResult> {
    return this.forProvider(options.provider ?? 'deepseek').chat(options);
  }

  public streamChat(options: ChatRequestOptions & { onDelta: (text: string) => void }): Promise<ChatResult> {
    return this.forProvider(options.provider ?? 'deepseek').streamChat(options);
  }

  private forProvider(provider: AiProviderId): AiClientLike {
    const protocol = getAiProviderProfile(provider).protocol;
    if (protocol === 'anthropic') return this.anthropic;
    if (protocol === 'gemini') return this.gemini;
    return this.compatible;
  }
}
