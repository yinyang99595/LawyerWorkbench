// 兼容旧引用：多厂商实现见 ai-config-service.ts。
import { AiConfigService, createAiConfigService, createElectronSecretCipher, type AiRequestConfig, type SecretCipher } from './ai-config-service';
import type { FetchLike } from './openai-compatible-client';
import type { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';

export { AiConfigService, createAiConfigService, createElectronSecretCipher, type AiRequestConfig, type SecretCipher };
/** @deprecated 请使用 AiConfigService。 */
export const DeepSeekConfigService = AiConfigService;
export type DeepSeekConfigService = AiConfigService;

export function createDeepSeekConfigService(root: string, gate: WorkspaceMaintenanceGate, fetchImpl?: FetchLike, cipher?: SecretCipher): AiConfigService {
  return createAiConfigService(root, gate, fetchImpl, cipher);
}
