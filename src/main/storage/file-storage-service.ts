import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ApplicationLogger } from '../logging/logger';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

const storageKeyPattern = /^objects\/[a-f0-9]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface StoredFile {
  storageKey: string;
  originalName: string;
  mimeType: string | null;
  size: number;
  sha256: string;
  createdAt: string;
}

export interface StagedFile extends StoredFile {
  stagingId: string;
}

export type StoredFileLocation = 'active' | 'trash' | 'staging';

export interface StoredFileLocations {
  active: boolean;
  trash: boolean;
  staging: boolean;
}

export interface FileStorageService {
  ensureReady(): Promise<void>;
  ensureRecoveryReady(): Promise<void>;
  completeRecovery(): Promise<void>;
  getRootDirectory(): string;
  planFromPath(sourcePath: string, mimeType?: string): Promise<StagedFile>;
  stagePlanned(sourcePath: string, file: StagedFile): Promise<void>;
  stageFromPath(sourcePath: string, mimeType?: string): Promise<StagedFile>;
  commitStaged(file: StagedFile): Promise<StoredFile>;
  discardStaged(stagingId: string): Promise<void>;
  saveFromPath(sourcePath: string, mimeType?: string): Promise<StoredFile>;
  read(storageKey: string): Promise<Buffer>;
  delete(storageKey: string): Promise<void>;
  restore(storageKey: string): Promise<void>;
  purge(storageKey: string): Promise<void>;
  exists(storageKey: string): Promise<boolean>;
  getMetadata(storageKey: string): Promise<Pick<StoredFile, 'storageKey' | 'size' | 'sha256'>>;
  calculateHash(storageKey: string): Promise<string>;
  inspectLocations(storageKey: string, stagingId?: string): Promise<StoredFileLocations>;
  getMetadataAt(storageKey: string, location: StoredFileLocation, stagingId?: string): Promise<Pick<StoredFile, 'storageKey' | 'size' | 'sha256'>>;
  quarantine(storageKey: string, operationId: string, location: StoredFileLocation, stagingId?: string): Promise<string>;
  listStoredRelativePaths(): Promise<{ active: string[]; trash: string[] }>;
  listStagingIds(): Promise<string[]>;
  getFilePath(storageKey: string): string;
  getMaintenanceGate(): WorkspaceMaintenanceGate;
}

export class LocalFileStorageService implements FileStorageService {
  private readonly rootDirectory: string;
  private directoriesInitialization: Promise<void> | undefined;
  private cleanup: Promise<void> | undefined;

  public constructor(
    rootDirectory: string,
    private readonly logger?: ApplicationLogger,
    private readonly maintenanceGate: WorkspaceMaintenanceGate = new WorkspaceMaintenanceGate()
  ) {
    this.rootDirectory = resolve(rootDirectory);
  }

  public async ensureReady(): Promise<void> {
    return this.maintenanceGate.withShared(async () => {
      await this.ensureRecoveryReadyInternal();
      if (!this.cleanup) {
        this.cleanup = this.cleanAbandonedStagingFiles();
      }
      await this.cleanup;
    });
  }

  public async ensureRecoveryReady(): Promise<void> {
    return this.maintenanceGate.withShared(() => this.ensureRecoveryReadyInternal());
  }

  public async completeRecovery(): Promise<void> {
    return this.ensureReady();
  }

  private async ensureRecoveryReadyInternal(): Promise<void> {
    if (!this.directoriesInitialization) {
      this.directoriesInitialization = this.initializeDirectories();
    }
    return this.directoriesInitialization;
  }

  public getRootDirectory(): string {
    return this.rootDirectory;
  }

  public getMaintenanceGate(): WorkspaceMaintenanceGate {
    return this.maintenanceGate;
  }

  public async saveFromPath(sourcePath: string, mimeType?: string): Promise<StoredFile> {
    return this.maintenanceGate.withShared(async () => {
      const staged = await this.planFromPathInternal(sourcePath, mimeType);
      try {
        await this.stagePlannedInternal(sourcePath, staged);
        return await this.commitStagedInternal(staged);
      } catch (error) {
        await rm(this.resolveStagingPath(staged.stagingId), { force: true });
        throw error;
      }
    });
  }

  public async stageFromPath(sourcePath: string, mimeType?: string): Promise<StagedFile> {
    return this.maintenanceGate.withShared(async () => {
      const planned = await this.planFromPathInternal(sourcePath, mimeType);
      await this.stagePlannedInternal(sourcePath, planned);
      return planned;
    });
  }

  public async planFromPath(sourcePath: string, mimeType?: string): Promise<StagedFile> {
    return this.maintenanceGate.withShared(() => this.planFromPathInternal(sourcePath, mimeType));
  }

  private async planFromPathInternal(sourcePath: string, mimeType?: string): Promise<StagedFile> {
    if (!isAbsolute(sourcePath)) {
      throw new Error('导入文件必须来自系统文件选择器提供的绝对路径。');
    }
    const sourceInfo = await stat(sourcePath);
    if (!sourceInfo.isFile()) {
      throw new Error('只能导入普通文件。');
    }

    await this.ensureRecoveryReadyInternal();
    const stagingId = randomUUID();
    const sha256 = await hashPath(sourcePath);
    return {
      storageKey: `objects/${sha256.slice(0, 2)}/${randomUUID()}`,
      stagingId,
      originalName: sanitizeOriginalName(basename(sourcePath)),
      mimeType: mimeType ?? null,
      size: sourceInfo.size,
      sha256,
      createdAt: new Date().toISOString()
    };
  }

  public async stagePlanned(sourcePath: string, file: StagedFile): Promise<void> {
    return this.maintenanceGate.withShared(() => this.stagePlannedInternal(sourcePath, file));
  }

  private async stagePlannedInternal(sourcePath: string, file: StagedFile): Promise<void> {
    const stagingPath = this.resolveStagingPath(file.stagingId);
    const hash = createHash('sha256');
    let copiedSize = 0;
    const hashTransform = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        copiedSize += chunk.length;
        hash.update(chunk);
        callback(null, chunk);
      }
    });
    try {
      await pipeline(createReadStream(sourcePath), hashTransform, createWriteStream(stagingPath, { flags: 'wx' }));
      if (copiedSize !== file.size || hash.digest('hex') !== file.sha256) {
        throw new Error('源文件在复制期间发生变化。');
      }
    } catch (error) {
      await rm(stagingPath, { force: true });
      await this.logger?.write('error', 'file_store_failed', errorMessage(error));
      throw error;
    }
  }

  public async commitStaged(file: StagedFile): Promise<StoredFile> {
    return this.maintenanceGate.withShared(() => this.commitStagedInternal(file));
  }

  private async commitStagedInternal(file: StagedFile): Promise<StoredFile> {
    const stagingPath = this.resolveStagingPath(file.stagingId);
    const targetPath = this.resolveActivePath(file.storageKey);
    await mkdir(dirname(targetPath), { recursive: true });
    await rename(stagingPath, targetPath);
    const { stagingId: _stagingId, ...stored } = file;
    void _stagingId;
    return stored;
  }

  public async discardStaged(stagingId: string): Promise<void> {
    return this.maintenanceGate.withShared(() => rm(this.resolveStagingPath(stagingId), { force: true }));
  }

  public async read(storageKey: string): Promise<Buffer> {
    return this.maintenanceGate.withShared(() => readFile(this.resolveActivePath(storageKey)));
  }

  public async delete(storageKey: string): Promise<void> {
    return this.maintenanceGate.withShared(async () => {
      const activePath = this.resolveActivePath(storageKey);
      const trashPath = this.resolveTrashPath(storageKey);
      await mkdir(dirname(trashPath), { recursive: true });
      await rename(activePath, trashPath);
    });
  }

  public async restore(storageKey: string): Promise<void> {
    return this.maintenanceGate.withShared(async () => {
      const activePath = this.resolveActivePath(storageKey);
      const trashPath = this.resolveTrashPath(storageKey);
      await mkdir(dirname(activePath), { recursive: true });
      await rename(trashPath, activePath);
    });
  }

  public async purge(storageKey: string): Promise<void> {
    return this.maintenanceGate.withShared(async () => {
      await Promise.all([
        rm(this.resolveActivePath(storageKey), { force: true }),
        rm(this.resolveTrashPath(storageKey), { force: true })
      ]);
    });
  }

  public async exists(storageKey: string): Promise<boolean> {
    return this.maintenanceGate.withShared(async () => {
      try {
        await access(this.resolveActivePath(storageKey));
        return true;
      } catch {
        return false;
      }
    });
  }

  public async getMetadata(storageKey: string): Promise<Pick<StoredFile, 'storageKey' | 'size' | 'sha256'>> {
    return this.maintenanceGate.withShared(async () => {
      const path = this.resolveActivePath(storageKey);
      const info = await stat(path);
      return { storageKey, size: info.size, sha256: await hashPath(path) };
    });
  }

  public async calculateHash(storageKey: string): Promise<string> {
    return this.maintenanceGate.withShared(() => hashPath(this.resolveActivePath(storageKey)));
  }

  public async inspectLocations(storageKey: string, stagingId?: string): Promise<StoredFileLocations> {
    return this.maintenanceGate.withShared(async () => ({
      active: await pathExists(this.resolveActivePath(storageKey)),
      trash: await pathExists(this.resolveTrashPath(storageKey)),
      staging: stagingId ? await pathExists(this.resolveStagingPath(stagingId)) : false
    }));
  }

  public async getMetadataAt(
    storageKey: string,
    location: StoredFileLocation,
    stagingId?: string
  ): Promise<Pick<StoredFile, 'storageKey' | 'size' | 'sha256'>> {
    return this.maintenanceGate.withShared(async () => {
      const path = this.resolveLocationPath(storageKey, location, stagingId);
      const info = await stat(path);
      return { storageKey, size: info.size, sha256: await hashPath(path) };
    });
  }

  public async quarantine(
    storageKey: string,
    operationId: string,
    location: StoredFileLocation,
    stagingId?: string
  ): Promise<string> {
    return this.maintenanceGate.withShared(async () => {
      assertUuid(operationId, '恢复操作 ID');
      const source = this.resolveLocationPath(storageKey, location, stagingId);
      const target = join(this.getRecoveryOrphansDirectory(), `${operationId}-${createHash('sha256').update(storageKey).digest('hex')}`);
      await mkdir(dirname(target), { recursive: true });
      await rename(source, target);
      return relative(this.rootDirectory, target).split(sep).join('/');
    });
  }

  public async listStoredRelativePaths(): Promise<{ active: string[]; trash: string[] }> {
    return this.maintenanceGate.withShared(async () => ({
      active: (await listFiles(this.getActiveDirectory())).map((path) => relative(this.rootDirectory, path).split(sep).join('/')),
      trash: (await listFiles(this.getTrashDirectory())).map((path) => relative(this.rootDirectory, path).split(sep).join('/'))
    }));
  }

  public async listStagingIds(): Promise<string[]> {
    return this.maintenanceGate.withShared(async () => {
      await this.ensureRecoveryReadyInternal();
      const entries = await readdir(this.getStagingDirectory(), { withFileTypes: true });
      return entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
    });
  }

  public getFilePath(storageKey: string): string {
    return this.resolveActivePath(storageKey);
  }

  private getActiveDirectory(): string {
    return join(this.rootDirectory, 'objects');
  }

  private getTrashDirectory(): string {
    return join(this.rootDirectory, '.trash');
  }

  private getStagingDirectory(): string {
    return join(this.rootDirectory, '.staging');
  }

  private getRecoveryOrphansDirectory(): string {
    return join(this.rootDirectory, '.recovery-orphans');
  }

  private resolveActivePath(storageKey: string): string {
    assertStorageKey(storageKey);
    return resolveWithin(this.rootDirectory, storageKey);
  }

  private resolveTrashPath(storageKey: string): string {
    assertStorageKey(storageKey);
    return resolveWithin(this.getTrashDirectory(), createHash('sha256').update(storageKey).digest('hex'));
  }

  private resolveStagingPath(stagingId: string): string {
    assertUuid(stagingId, '暂存文件 ID');
    return resolveWithin(this.getStagingDirectory(), stagingId);
  }

  private resolveLocationPath(storageKey: string, location: StoredFileLocation, stagingId?: string): string {
    if (location === 'active') {
      return this.resolveActivePath(storageKey);
    }
    if (location === 'trash') {
      return this.resolveTrashPath(storageKey);
    }
    if (!stagingId) {
      throw new Error('暂存位置缺少 stagingId。');
    }
    return this.resolveStagingPath(stagingId);
  }

  private async cleanAbandonedStagingFiles(): Promise<void> {
    const stagingDirectory = this.getStagingDirectory();
    const entries = await readdir(stagingDirectory, { withFileTypes: true });
    await Promise.all(entries.filter((entry) => entry.isFile()).map((entry) => rm(join(stagingDirectory, entry.name), { force: true })));
  }

  private async initializeDirectories(): Promise<void> {
    await Promise.all([
      mkdir(this.getActiveDirectory(), { recursive: true }),
      mkdir(this.getTrashDirectory(), { recursive: true }),
      mkdir(this.getStagingDirectory(), { recursive: true }),
      mkdir(this.getRecoveryOrphansDirectory(), { recursive: true })
    ]);
  }
}

export function resolveWithin(root: string, relativePath: string): string {
  const resolvedRoot = resolve(root);
  const target = resolve(resolvedRoot, relativePath);
  if (target === resolvedRoot || !target.startsWith(`${resolvedRoot}${sep}`)) {
    throw new Error('文件路径超出了受控数据目录。');
  }
  return target;
}

function assertStorageKey(storageKey: string): void {
  if (!storageKeyPattern.test(storageKey)) {
    throw new Error('文件存储键无效。');
  }
}

function sanitizeOriginalName(value: string): string {
  const withoutControls = [...value].map((character) => character.charCodeAt(0) < 32 ? '_' : character).join('');
  const normalized = withoutControls.replace(/[<>:"/\\|?*]/g, '_').trim();
  return normalized.slice(0, 255) || '未命名文件';
}

async function hashPath(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const result: string[] = [];
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      result.push(...await listFiles(path));
    } else if (entry.isFile()) {
      result.push(path);
    } else {
      throw new Error(`文件对象库包含不允许的链接或特殊文件：${path}`);
    }
  }
  return result;
}

function assertUuid(value: string, label: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${label} 无效。`);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown_error';
}
