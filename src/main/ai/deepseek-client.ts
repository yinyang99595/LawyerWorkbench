// 兼容旧引用：实际实现已统一到 OpenAI 兼容协议适配器。
export {
  AiRequestError,
  CONNECTION_TEST_PROMPT,
  OpenAiCompatibleClient as DeepSeekClient,
  OpenAiCompatibleClient,
  type ChatMessage,
  type ChatRequestOptions,
  type ChatResult,
  type FetchLike
} from './openai-compatible-client';
