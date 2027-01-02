import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { appConfigurationSchema, type AppConfiguration } from '../../shared/settings';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';

export type { AppConfiguration } from '../../shared/settings';

const defaultConfiguration: AppConfiguration = {
  version: 1,
  language: 'zh-CN',
  theme: 'system',
  themeTransition: 'ink',
  titleMaterial: 'silver',
  backupDirectory: null
};

export class AppConfigurationStore {
  public constructor(
    private readonly configurationPath: string,
    private readonly maintenanceGate: WorkspaceMaintenanceGate = new WorkspaceMaintenanceGate()
  ) {}

  public async load(): Promise<AppConfiguration> {
    return this.maintenanceGate.withShared(() => this.loadInternal());
  }

  public async save(configuration: AppConfiguration): Promise<void> {
    return this.maintenanceGate.withShared(() => this.saveInternal(configuration));
  }

  public async update(operation: (current: AppConfiguration) => AppConfiguration): Promise<AppConfiguration> {
    return this.maintenanceGate.withShared(async () => {
      const current = await this.loadInternal();
      const next = operation(current);
      await this.saveInternal(next);
      return next;
    });
  }

  private async loadInternal(): Promise<AppConfiguration> {
    try {
      const contents = await readFile(this.configurationPath, 'utf8');
      return appConfigurationSchema.parse(JSON.parse(contents));
    } catch (error) {
      if (isMissingFile(error)) {
        await this.saveInternal(defaultConfiguration);
        return defaultConfiguration;
      }

      throw new Error('应用配置无法读取或格式无效。');
    }
  }

  private async saveInternal(configuration: AppConfiguration): Promise<void> {
    const validated = appConfigurationSchema.parse(configuration);
    await mkdir(dirname(this.configurationPath), { recursive: true });
    const temporaryPath = `${this.configurationPath}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(validated, null, 2), { encoding: 'utf8', mode: 0o600 });
    await rename(temporaryPath, this.configurationPath);
  }
}

export function getConfigurationPath(dataDirectory: string): string {
  return join(dataDirectory, 'config', 'settings.json');
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
