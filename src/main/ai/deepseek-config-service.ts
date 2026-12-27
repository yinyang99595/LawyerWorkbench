import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { z } from 'zod';
import {
  DEEPSEEK_BASE_URL,
  DEEPSEEK_DOCS_VERIFIED_ON,
  DEEPSEEK_MODEL_IDS,
  DEEPSEEK_MODEL_OPTIONS,
  aiConfigSaveSchema,
  aiConnectionTestSchema,
  type AiConfigSaveInput,
  type AiConfigView,
  type AiConnectionTestInput,
  type AiConnectionTestResult,
  type DeepSeekModel
} from '../../shared/ai';
import type { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { AiRequestError, DeepSeekClient, type FetchLike } from './deepseek-client';

export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(value: string): string;
  decrypt(encrypted: string): string;
}

const settingsSchema = z.object({
  version: z.literal(1),
  provider: z.literal('deepseek'),
  baseUrl: z.string().min(1),
  model: z.enum(DEEPSEEK_MODEL_IDS)
}).strict();
const credentialSchema = z.object({
  version: z.literal(1),
  provider: z.literal('deepseek'),
  encryptedKey: z.string().min(1)
}).strict();

type SettingsFile = z.output<typeof settingsSchema>;

/** 运行时使用 Electron safeStorage（Windows 下为 DPAPI）加密密钥，不提供明文降级。 */
export function createElectronSecretCipher(): SecretCipher {
  return {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (value) => safeStorage.encryptString(value).toString('base64'),
    decrypt: (encrypted) => safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
  };
}

export class DeepSeekConfigService {
  private readonly settingsPath: string;
  private readonly credentialPath: string;
  private queue: Promise<unknown> = Promise.resolve();

  public constructor(
    root: string,
    private readonly gate: WorkspaceMaintenanceGate,
    private readonly client: DeepSeekClient = new DeepSeekClient(),
    private readonly cipher: SecretCipher = createElectronSecretCipher()
  ) {
    this.settingsPath = join(root, 'ai-settings.json');
    this.credentialPath = join(root, 'ai-credential.json');
  }

  public async getPublicConfig(): Promise<AiConfigView> {
    const settings = await this.readSettings();
    const configured = await this.hasCredentialFile();
    let secureStorageAvailable = false;
    try { secureStorageAvailable = this.cipher.isAvailable(); } catch { secureStorageAvailable = false; }
    return {
      provider: 'deepseek',
      baseUrl: settings.baseUrl,
      defaultBaseUrl: DEEPSEEK_BASE_URL,
      model: settings.model,
      models: DEEPSEEK_MODEL_OPTIONS,
      configured,
      secureStorageAvailable,
      docsVerifiedOn: DEEPSEEK_DOCS_VERIFIED_ON
    };
  }

  public async save(raw: AiConfigSaveInput): Promise<AiConfigView> {
    const input = aiConfigSaveSchema.parse(raw);
    await this.gate.withShared(async () => {
      const operation = this.queue.then(async () => {
        const hasExisting = await this.hasCredentialFile();
        if (!input.apiKey && !hasExisting) throw new Error('请填写 DeepSeek API Key。');
        if (input.apiKey) {
          if (!this.cipher.isAvailable()) throw new Error('当前系统安全存储不可用，无法保存 API Key。');
          const encrypted = this.cipher.encrypt(input.apiKey);
          await this.writeAtomic(this.credentialPath, JSON.stringify(credentialSchema.parse({ version: 1, provider: 'deepseek', encryptedKey: encrypted })));
        }
        await this.writeAtomic(this.settingsPath, JSON.stringify(settingsSchema.parse({ version: 1, provider: 'deepseek', baseUrl: input.baseUrl, model: input.model })));
      });
      this.queue = operation.catch(() => undefined);
      await operation;
    });
    return this.getPublicConfig();
  }

  public async testConnection(raw: AiConnectionTestInput): Promise<AiConnectionTestResult> {
    const input = aiConnectionTestSchema.parse(raw);
    const settings = await this.readSettings();
    const baseUrl = input.baseUrl ?? settings.baseUrl;
    const model = input.model ?? settings.model;
    let apiKey = input.apiKey;
    if (!apiKey) {
      try { apiKey = await this.readApiKey(); }
      catch (error) { return { ok: false, category: 'config', message: error instanceof Error ? error.message : '尚未配置 DeepSeek API Key。' }; }
    }
    return this.client.testConnection({ baseUrl, apiKey, model });
  }

  public async getRequestConfig(): Promise<{ baseUrl: string; model: DeepSeekModel; apiKey: string }> {
    const settings = await this.readSettings();
    const apiKey = await this.readApiKey();
    return { baseUrl: settings.baseUrl, model: settings.model, apiKey };
  }

  public async readApiKey(): Promise<string> {
    let raw: string;
    try { raw = await readFile(this.credentialPath, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new AiRequestError('config', '尚未配置 DeepSeek API Key，请先到设置页填写并保存。');
      throw new AiRequestError('config', '读取已保存的 API Key 失败，请重新填写并保存。');
    }
    try {
      const credential = credentialSchema.parse(JSON.parse(raw));
      if (!this.cipher.isAvailable()) throw new Error('secure-storage-unavailable');
      const value = this.cipher.decrypt(credential.encryptedKey);
      if (!value) throw new Error('empty-key');
      return value;
    } catch {
      throw new AiRequestError('config', '已保存的 API Key 无法解密，请重新填写并保存。');
    }
  }

  private async readSettings(): Promise<SettingsFile> {
    try {
      return settingsSchema.parse(JSON.parse(await readFile(this.settingsPath, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { version: 1, provider: 'deepseek', baseUrl: DEEPSEEK_BASE_URL, model: 'deepseek-flash' };
      }
      if (error instanceof SyntaxError || error instanceof z.ZodError) {
        return { version: 1, provider: 'deepseek', baseUrl: DEEPSEEK_BASE_URL, model: 'deepseek-flash' };
      }
      throw error;
    }
  }

  private async hasCredentialFile(): Promise<boolean> {
    try { await readFile(this.credentialPath, 'utf8'); return true; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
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

export function createDeepSeekConfigService(root: string, gate: WorkspaceMaintenanceGate, fetchImpl?: FetchLike, cipher?: SecretCipher): DeepSeekConfigService {
  return new DeepSeekConfigService(root, gate, new DeepSeekClient(fetchImpl), cipher);
}