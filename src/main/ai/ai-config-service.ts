import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { z } from 'zod';
import {
  AI_PROVIDER_IDS,
  AI_PROVIDER_PROFILES,
  aiConfigSaveSchema,
  aiConnectionTestSchema,
  getAiProviderProfile,
  modelsForProvider,
  type AiConfigSaveInput,
  type AiConfigView,
  type AiConnectionTestInput,
  type AiConnectionTestResult,
  type AiProviderId,
  type AiProviderView
} from '../../shared/ai';
import type { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { AiClient } from './ai-client';
import { AiRequestError, type AiClientLike, type FetchLike } from './ai-errors';

export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(value: string): string;
  decrypt(encrypted: string): string;
}

const legacySettingsSchema = z.object({
  version: z.literal(1),
  provider: z.literal('deepseek'),
  baseUrl: z.string().min(1),
  model: z.string().min(1)
}).strict();
const legacyCredentialSchema = z.object({
  version: z.literal(1),
  provider: z.literal('deepseek'),
  encryptedKey: z.string().min(1)
}).strict();
const providerEntrySchema = z.object({
  baseUrl: z.string().min(1),
  model: z.string().min(1)
}).strict();
const settingsV2Schema = z.object({
  version: z.literal(2),
  activeProvider: z.enum(AI_PROVIDER_IDS),
  providers: z.record(z.enum(AI_PROVIDER_IDS), providerEntrySchema)
}).strict();
const credentialsV2Schema = z.object({
  version: z.literal(2),
  encryptedKeys: z.record(z.enum(AI_PROVIDER_IDS), z.string().min(1))
}).strict();

type ProviderEntry = z.output<typeof providerEntrySchema>;
type SettingsV2 = z.output<typeof settingsV2Schema>;
type CredentialsV2 = z.output<typeof credentialsV2Schema>;

export interface AiRequestConfig {
  provider: AiProviderId;
  displayName: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** 运行时使用 Electron safeStorage（Windows 下为 DPAPI）加密密钥，不提供明文降级。 */
export function createElectronSecretCipher(): SecretCipher {
  return {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (value) => safeStorage.encryptString(value).toString('base64'),
    decrypt: (encrypted) => safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
  };
}

function defaultEntry(provider: AiProviderId): ProviderEntry {
  const profile = getAiProviderProfile(provider);
  return { baseUrl: profile.baseUrl, model: profile.defaultModel };
}

/**
 * 多厂商配置与密钥服务。
 *
 * 存储布局（均在应用数据根目录，不进入普通备份）：
 * - ai-providers.json  version 2：activeProvider + 每个厂商的 baseUrl/model（非密钥）
 * - ai-credentials.json version 2：每个厂商各自的 DPAPI 加密密文（无明文）
 * - ai-settings.json / ai-credential.json 为旧版 version 1（仅 DeepSeek），只读迁移；
 *   只有在新版两个文件都原子写入成功后才会清理旧文件，首次写入前旧 Key 始终保持原样。
 */
export class AiConfigService {
  private readonly legacySettingsPath: string;
  private readonly legacyCredentialPath: string;
  private readonly settingsPath: string;
  private readonly credentialPath: string;
  private queue: Promise<unknown> = Promise.resolve();

  public constructor(
    root: string,
    private readonly gate: WorkspaceMaintenanceGate,
    private readonly client: AiClientLike = new AiClient(),
    private readonly cipher: SecretCipher = createElectronSecretCipher()
  ) {
    this.legacySettingsPath = join(root, 'ai-settings.json');
    this.legacyCredentialPath = join(root, 'ai-credential.json');
    this.settingsPath = join(root, 'ai-providers.json');
    this.credentialPath = join(root, 'ai-credentials.json');
  }

  public async getPublicConfig(): Promise<AiConfigView> {
    const settings = await this.readSettings();
    const credentials = await this.readCredentials();
    let secureStorageAvailable = false;
    try { secureStorageAvailable = this.cipher.isAvailable(); } catch { secureStorageAvailable = false; }
    const providers: AiProviderView[] = AI_PROVIDER_PROFILES.map((profile) => {
      const entry = settings.providers[profile.id] ?? defaultEntry(profile.id);
      return {
        id: profile.id,
        displayName: profile.displayName,
        baseUrl: entry.baseUrl,
        defaultBaseUrl: profile.baseUrl,
        model: entry.model,
        defaultModel: profile.defaultModel,
        models: modelsForProvider(profile.id, entry.model),
        configured: Boolean(credentials.encryptedKeys[profile.id]),
        docsUrl: profile.docsUrl,
        docsVerifiedOn: profile.docsVerifiedOn,
        protocol: profile.protocol
      };
    });
    const active = providers.find((item) => item.id === settings.activeProvider) ?? providers[0];
    return {
      version: 2,
      activeProvider: active.id,
      activeProviderLabel: active.displayName,
      providers,
      secureStorageAvailable,
      provider: active.id,
      displayName: active.displayName,
      baseUrl: active.baseUrl,
      defaultBaseUrl: active.defaultBaseUrl,
      model: active.model,
      models: active.models,
      configured: active.configured,
      docsUrl: active.docsUrl,
      docsVerifiedOn: active.docsVerifiedOn
    };
  }

  public async save(raw: AiConfigSaveInput): Promise<AiConfigView> {
    const input = aiConfigSaveSchema.parse(raw);
    await this.gate.withShared(async () => {
      const operation = this.queue.then(async () => {
        const current = await this.readSettings();
        const provider = input.provider ?? current.activeProvider;
        if (!AI_PROVIDER_IDS.includes(provider)) throw new Error('未知的 AI 厂商。');
        const displayName = getAiProviderProfile(provider).displayName;
        const credentials = await this.readCredentials();
        const existingEncrypted = credentials.encryptedKeys[provider];
        if (!input.apiKey && !existingEncrypted) throw new Error(`请填写 ${displayName} API Key。`);
        const nextKeys: Partial<Record<AiProviderId, string>> = { ...credentials.encryptedKeys };
        if (input.apiKey) {
          if (!this.cipher.isAvailable()) throw new Error('当前系统安全存储不可用，无法保存 API Key。');
          nextKeys[provider] = this.cipher.encrypt(input.apiKey);
        }
        const nextSettings: SettingsV2 = {
          version: 2,
          activeProvider: provider,
          providers: {
            ...current.providers,
            [provider]: { baseUrl: input.baseUrl, model: input.model }
          }
        };
        const nextCredentials: CredentialsV2 = { version: 2, encryptedKeys: nextKeys };
        // 先写密钥（含旧 Key 迁移内容），再写配置；两者都成功后才清理旧文件。
        await this.writeAtomic(this.credentialPath, JSON.stringify(credentialsV2Schema.parse(nextCredentials)));
        await this.writeAtomic(this.settingsPath, JSON.stringify(settingsV2Schema.parse(nextSettings)));
        const legacy = await this.inspectLegacy();
        if (!legacy.settingsPresent || legacy.settingsValid) await rm(this.legacySettingsPath, { force: true }).catch(() => undefined);
        if (!legacy.credentialPresent || legacy.credentialValid) await rm(this.legacyCredentialPath, { force: true }).catch(() => undefined);
      });
      this.queue = operation.catch(() => undefined);
      await operation;
    });
    return this.getPublicConfig();
  }

  public async testConnection(raw: AiConnectionTestInput): Promise<AiConnectionTestResult> {
    const input = aiConnectionTestSchema.parse(raw);
    const settings = await this.readSettings();
    const provider = input.provider ?? settings.activeProvider;
    const entry = settings.providers[provider] ?? defaultEntry(provider);
    const name = getAiProviderProfile(provider).displayName;
    const baseUrl = input.baseUrl ?? entry.baseUrl;
    const model = input.model ?? entry.model;
    let apiKey = input.apiKey;
    if (!apiKey) {
      try {
        apiKey = await this.readStoredApiKey(provider);
      } catch (error) {
        return {
          ok: false,
          provider,
          category: 'config',
          message: error instanceof Error ? error.message : `尚未配置 ${name} API Key，请先填写并保存。`
        };
      }
    }
    if (!apiKey) return { ok: false, provider, category: 'config', message: `尚未配置 ${name} API Key，请先填写并保存。` };
    return this.client.testConnection({ provider, baseUrl, apiKey, model });
  }

  public async getRequestConfig(): Promise<AiRequestConfig> {
    const settings = await this.readSettings();
    const provider = settings.activeProvider;
    const entry = settings.providers[provider] ?? defaultEntry(provider);
    const apiKey = await this.readStoredApiKey(provider);
    return {
      provider,
      displayName: getAiProviderProfile(provider).displayName,
      baseUrl: entry.baseUrl,
      model: entry.model,
      apiKey
    };
  }

  /** 兼容旧调用：读取当前生效厂商的 API Key。 */
  public async readApiKey(): Promise<string> {
    const settings = await this.readSettings();
    return this.readStoredApiKey(settings.activeProvider);
  }

  public async readStoredApiKey(provider: AiProviderId): Promise<string> {
    const name = getAiProviderProfile(provider).displayName;
    const credentials = await this.readCredentials();
    const encrypted = credentials.encryptedKeys[provider];
    if (!encrypted) throw new AiRequestError('config', `尚未配置 ${name} API Key，请先到设置页填写并保存。`);
    try {
      if (!this.cipher.isAvailable()) throw new Error('secure-storage-unavailable');
      const value = this.cipher.decrypt(encrypted);
      if (!value) throw new Error('empty-key');
      return value;
    } catch {
      throw new AiRequestError('config', `已保存的 ${name} API Key 无法解密，请重新填写并保存。`);
    }
  }

  private async readSettings(): Promise<SettingsV2> {
    const v2 = await this.tryReadJson(this.settingsPath);
    if (v2 !== undefined) {
      const parsed = settingsV2Schema.safeParse(v2);
      if (parsed.success) return parsed.data;
    }
    // 未发现可用的 v2 配置：无损读取 v1（仅 DeepSeek）；不删除旧文件。
    const legacyRaw = await this.tryReadJson(this.legacySettingsPath);
    if (legacyRaw !== undefined) {
      const legacy = legacySettingsSchema.safeParse(legacyRaw);
      if (legacy.success) {
        return {
          version: 2,
          activeProvider: 'deepseek',
          providers: { deepseek: { baseUrl: legacy.data.baseUrl, model: legacy.data.model } }
        };
      }
    }
    return { version: 2, activeProvider: 'deepseek', providers: {} };
  }

  private async readCredentials(): Promise<CredentialsV2> {
    const v2 = await this.tryReadJson(this.credentialPath);
    if (v2 !== undefined) {
      const parsed = credentialsV2Schema.safeParse(v2);
      if (parsed.success) return parsed.data;
    }
    const legacyRaw = await this.tryReadJson(this.legacyCredentialPath);
    if (legacyRaw !== undefined) {
      const legacy = legacyCredentialSchema.safeParse(legacyRaw);
      if (legacy.success) {
        return { version: 2, encryptedKeys: { deepseek: legacy.data.encryptedKey } };
      }
    }
    return { version: 2, encryptedKeys: {} };
  }

  private async inspectLegacy(): Promise<{ settingsPresent: boolean; settingsValid: boolean; credentialPresent: boolean; credentialValid: boolean }> {
    const settingsRaw = await this.tryReadJson(this.legacySettingsPath);
    const credentialRaw = await this.tryReadJson(this.legacyCredentialPath);
    return {
      settingsPresent: settingsRaw !== undefined,
      settingsValid: settingsRaw !== undefined && legacySettingsSchema.safeParse(settingsRaw).success,
      credentialPresent: credentialRaw !== undefined,
      credentialValid: credentialRaw !== undefined && legacyCredentialSchema.safeParse(credentialRaw).success
    };
  }

  private async tryReadJson(path: string): Promise<unknown | undefined> {
    try {
      const raw = await readFile(path, 'utf8');
      try { return JSON.parse(raw) as unknown; } catch { return undefined; }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  private async writeAtomic(path: string, content: string): Promise<void> {
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, content, { flag: 'wx', mode: 0o600 });
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }
}

export function createAiConfigService(root: string, gate: WorkspaceMaintenanceGate, fetchImpl?: FetchLike, cipher?: SecretCipher): AiConfigService {
  return new AiConfigService(root, gate, new AiClient(fetchImpl), cipher);
}
