import { access, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import initSqlJs from 'sql.js';
import { CURRENT_SCHEMA_VERSION, type WorkspaceEnvironment } from '../../shared/application-identity';
import {
  WorkspaceIdentityError,
  WorkspaceIdentityStore,
  type WorkspaceIdentity
} from './workspace-identity';
import type { WorkspacePathSafetyPolicy } from './workspace-path-safety';

export type DataRootResolution =
  | { status: 'ready'; dataRoot: string; identity: WorkspaceIdentity; source: 'locator' }
  | { status: 'confirmation-required'; action: 'initialize' | 'adopt'; dataRoot: string; schemaVersion: number };

export class DataRootResolutionError extends Error {}

export interface DataRootResolverOptions {
  environment: WorkspaceEnvironment;
  currentUserDataPath: string;
  locatorPath: string;
  historicalDataPaths: string[];
  overridePath?: string;
  identityStore: WorkspaceIdentityStore;
  pathSafety: WorkspacePathSafetyPolicy;
}

interface WorkspaceCandidate {
  dataRoot: string;
  schemaVersion: number;
  identity: WorkspaceIdentity | null;
}

export class DataRootResolver {
  public constructor(private readonly options: DataRootResolverOptions) {}

  public async resolve(): Promise<DataRootResolution> {
    await this.options.pathSafety.validateForCreation(dirname(this.options.locatorPath));
    await this.validateExistingFileIfPresent(this.options.locatorPath);
    const locator = await this.options.identityStore.readLocator(this.options.locatorPath);
    if (locator) {
      if (locator.environment !== this.options.environment) {
        throw new DataRootResolutionError('工作区定位文件属于其他运行环境。');
      }
      if (this.options.overridePath) {
        const overrideRoot = await this.normalizeCandidatePath(this.options.overridePath);
        const locatorRoot = await this.normalizeCandidatePath(locator.dataRoot);
        if (!samePath(overrideRoot, locatorRoot)) {
          throw new DataRootResolutionError('PLW_DATA_DIR 与已确认的工作区定位文件冲突，已停止启动。');
        }
      }
      const dataRoot = await this.options.pathSafety.validateExisting(locator.dataRoot);
      await this.validateExistingFileIfPresent(this.options.identityStore.getMarkerPath(dataRoot));
      const identity = await this.options.identityStore.readMarker(dataRoot);
      if (!identity) {
        throw new DataRootResolutionError('定位文件指向的目录缺少 workspace.json，已停止启动。');
      }
      this.options.identityStore.assertCompatible(identity, this.options.environment);
      this.options.identityStore.assertLocatorMatches(locator, identity, dataRoot);
      await this.validateExistingFileIfPresent(join(dataRoot, 'data', 'workbench.db'));
      await assertDatabasePresent(dataRoot, identity.schemaVersion);
      return { status: 'ready', dataRoot, identity, source: 'locator' };
    }

    const paths = await this.getCandidatePaths();
    const candidates: WorkspaceCandidate[] = [];
    for (const path of paths) {
      const candidate = await this.inspectCandidate(path);
      if (candidate) {
        candidates.push(candidate);
      }
    }
    if (candidates.length > 1) {
      throw new DataRootResolutionError(`发现 ${candidates.length} 个有效工作区，必须人工确认，程序不会自动选择或合并。`);
    }
    if (candidates.length === 1) {
      const candidate = candidates[0];
      if (!candidate) {
        throw new DataRootResolutionError('工作区候选状态无效。');
      }
      return {
        status: 'confirmation-required',
        action: 'adopt',
        dataRoot: candidate.dataRoot,
        schemaVersion: candidate.schemaVersion
      };
    }

    const requestedRoot = this.options.overridePath ?? this.options.currentUserDataPath;
    const dataRoot = await this.options.pathSafety.validateForCreation(requestedRoot);
    if (await hasBusinessFootprint(dataRoot)) {
      throw new DataRootResolutionError('目标目录包含无法确认的业务数据，已拒绝创建空白数据库。');
    }
    return { status: 'confirmation-required', action: 'initialize', dataRoot, schemaVersion: 0 };
  }

  public async confirm(resolution: Extract<DataRootResolution, { status: 'confirmation-required' }>): Promise<Extract<DataRootResolution, { status: 'ready' }>> {
    const dataRoot = resolution.action === 'initialize'
      ? await this.options.pathSafety.validateForCreation(resolution.dataRoot)
      : await this.options.pathSafety.validateExisting(resolution.dataRoot);

    let identity = await this.options.identityStore.readMarker(dataRoot);
    if (resolution.action === 'initialize') {
      if (await hasBusinessFootprint(dataRoot)) {
        throw new DataRootResolutionError('确认期间目标目录出现业务数据，已停止初始化。');
      }
      await mkdir(dataRoot, { recursive: true });
      await this.options.pathSafety.validateExisting(dataRoot);
      identity = await this.options.identityStore.createMarker({
        dataRoot,
        environment: this.options.environment,
        schemaVersion: 0
      });
    } else {
      let currentSchemaVersion: number;
      try {
        currentSchemaVersion = await inspectSchemaVersion(join(dataRoot, 'data', 'workbench.db'));
      } catch (error) {
        if (isMissingFile(error) && resolution.schemaVersion === 0 && identity?.schemaVersion === 0) {
          currentSchemaVersion = 0;
        } else {
          throw error;
        }
      }
      if (currentSchemaVersion !== resolution.schemaVersion) {
        throw new DataRootResolutionError('确认期间数据库版本发生变化，已停止采用该工作区。');
      }
      if (!identity) {
        identity = await this.options.identityStore.createMarker({
          dataRoot,
          environment: this.options.environment,
          schemaVersion: currentSchemaVersion
        });
      }
    }

    this.options.identityStore.assertCompatible(identity, this.options.environment);
    await this.options.pathSafety.validateExisting(dataRoot);
    await this.options.identityStore.writeLocator(this.options.locatorPath, identity, dataRoot);
    await this.options.pathSafety.validateExisting(this.options.identityStore.getMarkerPath(dataRoot));
    await this.options.pathSafety.validateExisting(this.options.locatorPath);
    const locator = await this.options.identityStore.readLocator(this.options.locatorPath);
    if (!locator) {
      throw new DataRootResolutionError('工作区定位文件写入后无法读取。');
    }
    this.options.identityStore.assertLocatorMatches(locator, identity, dataRoot);
    return { status: 'ready', dataRoot, identity, source: 'locator' };
  }

  private async getCandidatePaths(): Promise<string[]> {
    const paths = [
      this.options.overridePath,
      this.options.currentUserDataPath,
      ...this.options.historicalDataPaths
    ].filter((path): path is string => Boolean(path));
    const result: string[] = [];
    for (const path of paths) {
      const normalized = await this.normalizeCandidatePath(path);
      if (!result.some((existing) => samePath(existing, normalized))) {
        result.push(normalized);
      }
    }
    return result;
  }

  private async normalizeCandidatePath(path: string): Promise<string> {
    try {
      await access(path);
      return this.options.pathSafety.validateExisting(path);
    } catch (error) {
      if (!isMissingFile(error)) {
        throw error;
      }
      return this.options.pathSafety.validateForCreation(path);
    }
  }

  private async inspectCandidate(path: string): Promise<WorkspaceCandidate | null> {
    const markerPath = this.options.identityStore.getMarkerPath(path);
    await this.validateExistingFileIfPresent(markerPath);
    let identity: WorkspaceIdentity | null;
    try {
      identity = await this.options.identityStore.readMarker(path);
    } catch (error) {
      if (error instanceof WorkspaceIdentityError) {
        throw new DataRootResolutionError(`${markerPath} 无法验证，程序不会猜测其他数据位置。`);
      }
      throw error;
    }

    const databasePath = join(path, 'data', 'workbench.db');
    await this.validateExistingFileIfPresent(databasePath);
    if (identity) {
      this.options.identityStore.assertCompatible(identity, this.options.environment);
      let schemaVersion: number;
      try {
        schemaVersion = await inspectSchemaVersion(databasePath);
      } catch (error) {
        if (isMissingFile(error) && identity.schemaVersion === 0) {
          return { dataRoot: path, schemaVersion: 0, identity };
        }
        throw error;
      }
      if (schemaVersion !== identity.schemaVersion && identity.schemaVersion !== 0) {
        throw new DataRootResolutionError('workspace.json 记录的 schemaVersion 与数据库不一致。');
      }
      return { dataRoot: path, schemaVersion, identity };
    }

    try {
      const schemaVersion = await inspectSchemaVersion(databasePath);
      return { dataRoot: path, schemaVersion, identity: null };
    } catch (error) {
      if (isMissingFile(error)) {
        return null;
      }
      throw error;
    }
  }

  private async validateExistingFileIfPresent(path: string): Promise<void> {
    try {
      await access(path);
      await this.options.pathSafety.validateExisting(path);
    } catch (error) {
      if (!isMissingFile(error)) {
        throw error;
      }
    }
  }
}

export function defaultHistoricalDataPaths(appDataPath: string): string[] {
  return [
    join(appDataPath, 'PersonalLawyerWorkbench'),
    join(appDataPath, '个人律师工作台'),
    join(appDataPath, 'personal-lawyer-workbench')
  ];
}

export function defaultLocatorPath(appDataPath: string, environment: WorkspaceEnvironment): string {
  const fileName = environment === 'production' ? 'locator.json' : `locator.${environment}.json`;
  return join(appDataPath, 'PersonalLawyerWorkbenchBootstrap', fileName);
}

async function assertDatabasePresent(dataRoot: string, markerSchemaVersion: number): Promise<void> {
  const databasePath = join(dataRoot, 'data', 'workbench.db');
  try {
    const schemaVersion = await inspectSchemaVersion(databasePath);
    if (markerSchemaVersion !== 0 && markerSchemaVersion !== schemaVersion) {
      throw new DataRootResolutionError('定位工作区的数据库版本与 workspace.json 不一致。');
    }
  } catch (error) {
    if (isMissingFile(error) && markerSchemaVersion === 0) {
      return;
    }
    if (isMissingFile(error)) {
      throw new DataRootResolutionError('定位工作区缺少 workbench.db，已拒绝创建替代数据库。');
    }
    throw error;
  }
}

async function inspectSchemaVersion(databasePath: string): Promise<number> {
  const contents = await readFile(databasePath);
  if (contents.length < 16 || contents.subarray(0, 16).toString('binary') !== 'SQLite format 3\u0000') {
    throw new DataRootResolutionError('发现的 workbench.db 不是有效 SQLite 数据库。');
  }
  const SQLite = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
  const database = new SQLite.Database(contents);
  try {
    const migrationTable = database.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")[0];
    if (!migrationTable) {
      throw new DataRootResolutionError('现有数据库缺少 schema_migrations，不能自动采用。');
    }
    const value = database.exec('SELECT COALESCE(MAX(version), 0) FROM schema_migrations')[0]?.values[0]?.[0];
    const version = Number(value ?? 0);
    if (!Number.isInteger(version) || version < 1 || version > CURRENT_SCHEMA_VERSION) {
      throw new DataRootResolutionError(`数据库 schema version ${version} 不在本阶段可采用范围内。`);
    }
    return version;
  } finally {
    database.close();
  }
}

async function hasBusinessFootprint(dataRoot: string): Promise<boolean> {
  const paths = [
    join(dataRoot, 'workspace.json'),
    join(dataRoot, 'data'),
    join(dataRoot, 'files'),
    join(dataRoot, 'config')
  ];
  for (const path of paths) {
    try {
      await access(path);
      return true;
    } catch (error) {
      if (!isMissingFile(error)) {
        throw error;
      }
    }
  }
  return false;
}

function samePath(left: string, right: string): boolean {
  return resolve(left).toLocaleLowerCase('en-US') === resolve(right).toLocaleLowerCase('en-US');
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
