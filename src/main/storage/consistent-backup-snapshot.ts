import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { APPLICATION_VERSION } from '../../shared/application-identity';
import { DatabaseService } from '../database/database-connection';
import type { ApplicationLogger } from '../logging/logger';
import { type BackupEntry, backupManifestV2Schema, type BackupManifestV2, assertBackupEntryPath } from './backup-format';
import type { FileStorageService } from './file-storage-service';
import { LocalFileStorageService } from './file-storage-service';
import { WorkspaceAttachmentIntegrityService } from './workspace-attachment-integrity';
import { WorkspaceIdentityStore } from './workspace-identity';
import type { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

export interface ConsistentBackupSnapshot {
  root: string;
  manifest: BackupManifestV2;
}

export class ConsistentBackupSnapshotError extends Error {}

export interface ConsistentBackupSnapshotOptions {
  afterFileCopied?: (source: string, target: string) => Promise<void> | void;
}

export class ConsistentBackupSnapshotManager {
  private readonly dataRoot: string;
  private readonly backupDirectory: string;
  private readonly configurationPath: string;

  public constructor(
    dataRoot: string,
    private readonly database: DatabaseService,
    private readonly liveFiles: FileStorageService,
    private readonly maintenanceGate: WorkspaceMaintenanceGate,
    private readonly logger?: ApplicationLogger,
    private readonly options: ConsistentBackupSnapshotOptions = {}
  ) {
    this.dataRoot = resolve(dataRoot);
    this.backupDirectory = join(this.dataRoot, 'backups');
    this.configurationPath = join(this.dataRoot, 'config', 'settings.json');
  }

  public async create(input?: { backupId?: string; createdAt?: string }): Promise<ConsistentBackupSnapshot> {
    const token = this.maintenanceGate.currentToken();
    if (!token || token.mode !== 'exclusive') {
      throw new ConsistentBackupSnapshotError('一致性快照必须在 maintenance exclusive token 中创建。');
    }
    const identity = await new WorkspaceIdentityStore().readMarker(this.dataRoot);
    if (!identity) {
      throw new ConsistentBackupSnapshotError('工作区缺少 workspace.json，不能创建备份。');
    }
    const stagingIds = await this.liveFiles.listStagingIds();
    if (stagingIds.length > 0) {
      throw new ConsistentBackupSnapshotError('存在尚未完成的上传暂存文件，拒绝创建备份。');
    }

    const backupId = input?.backupId ?? randomUUID();
    const createdAt = input?.createdAt ?? new Date().toISOString();
    const snapshotParent = join(this.backupDirectory, '.snapshot-staging');
    await mkdir(snapshotParent, { recursive: true });
    const snapshotRoot = join(snapshotParent, backupId);
    await mkdir(snapshotRoot, { recursive: false });
    try {
      const entries: BackupEntry[] = [];
      const databaseSnapshot = await this.database.createSnapshot();
      const schemaVersion = await this.database.getSchemaVersion();
      const databaseTarget = join(snapshotRoot, 'database', 'workbench.db');
      await durableWrite(databaseTarget, databaseSnapshot);
      entries.push(await snapshotEntry(snapshotRoot, databaseTarget, 'database/workbench.db'));

      if (await pathExists(this.configurationPath)) {
        const target = join(snapshotRoot, 'config', 'settings.json');
        await copyStableFile(this.configurationPath, target, this.options.afterFileCopied);
        entries.push(await snapshotEntry(snapshotRoot, target, 'config/settings.json'));
      }

      const livePaths = await this.liveFiles.listStoredRelativePaths();
      for (const relativePath of [...livePaths.active, ...livePaths.trash].sort()) {
        const archivePath = `files/${relativePath}`;
        assertBackupEntryPath(archivePath, false);
        const source = resolveWithin(this.liveFiles.getRootDirectory(), relativePath);
        const target = resolveWithin(snapshotRoot, archivePath);
        await copyStableFile(source, target, this.options.afterFileCopied);
        entries.push(await snapshotEntry(snapshotRoot, target, archivePath));
      }

      const manifest = backupManifestV2Schema.parse({
        backupFormatVersion: 2,
        workspaceLayoutVersion: identity.workspaceLayoutVersion,
        schemaVersion,
        workspaceId: identity.workspaceId,
        backupId,
        createdAt,
        applicationVersion: APPLICATION_VERSION,
        entries
      });
      await durableWrite(join(snapshotRoot, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2)));
      await this.verifySnapshot(snapshotRoot, manifest);
      await this.logger?.write('info', 'backup_snapshot_created');
      return { root: snapshotRoot, manifest };
    } catch (error) {
      await rm(snapshotRoot, { recursive: true, force: true });
      throw error;
    }
  }

  public async discard(snapshot: ConsistentBackupSnapshot): Promise<void> {
    const expectedParent = resolve(this.backupDirectory, '.snapshot-staging');
    const root = resolve(snapshot.root);
    if (!root.startsWith(`${expectedParent}${sep}`)) {
      throw new ConsistentBackupSnapshotError('拒绝清理工作区快照目录之外的路径。');
    }
    await rm(root, { recursive: true, force: true });
  }

  private async verifySnapshot(root: string, manifest: BackupManifestV2): Promise<void> {
    const databasePath = join(root, 'database', 'workbench.db');
    await DatabaseService.validateFile(databasePath);
    const snapshotFilesRoot = join(root, 'files');
    await Promise.all([
      mkdir(join(snapshotFilesRoot, 'objects'), { recursive: true }),
      mkdir(join(snapshotFilesRoot, '.trash'), { recursive: true })
    ]);
    const snapshotFiles = new LocalFileStorageService(snapshotFilesRoot, this.logger, this.maintenanceGate);
    await new WorkspaceAttachmentIntegrityService(snapshotFiles).verify(databasePath);

    const declared = new Set(manifest.entries.map((entry) => entry.path));
    if (declared.size !== manifest.entries.length) {
      throw new ConsistentBackupSnapshotError('快照 Manifest 包含重复路径。');
    }
    for (const entry of manifest.entries) {
      assertBackupEntryPath(entry.path, false);
      const path = resolveWithin(root, entry.path);
      const actual = await snapshotEntry(root, path, entry.path);
      if (actual.size !== entry.size || actual.sha256 !== entry.sha256) {
        throw new ConsistentBackupSnapshotError(`快照文件校验失败：${entry.path}`);
      }
    }
    const actualFiles = (await listFiles(root))
      .map((path) => relative(root, path).split(sep).join('/'))
      .filter((path) => path !== 'manifest.json');
    const undeclared = actualFiles.filter((path) => !declared.has(path));
    if (actualFiles.length !== declared.size || undeclared.length > 0) {
      throw new ConsistentBackupSnapshotError(`快照包含未声明文件：${undeclared[0] ?? 'unknown'}`);
    }
  }
}

async function copyStableFile(
  source: string,
  target: string,
  afterFileCopied?: (source: string, target: string) => Promise<void> | void
): Promise<void> {
  const before = await lstat(source);
  if (!before.isFile() || before.isSymbolicLink()) {
    throw new ConsistentBackupSnapshotError(`快照源不是普通文件：${source}`);
  }
  await mkdir(dirname(target), { recursive: true });
  const hash = createHash('sha256');
  let copiedSize = 0;
  const input = createReadStream(source);
  const output = createWriteStream(target, { flags: 'wx', mode: 0o600 });
  input.on('data', (chunk: string | Buffer) => {
    const contents = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    copiedSize += contents.length;
    hash.update(contents);
  });
  await pipeline(input, output);
  await syncFile(target);
  await afterFileCopied?.(source, target);
  const after = await lstat(source);
  if (
    before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs || copiedSize !== before.size
  ) {
    throw new ConsistentBackupSnapshotError(`快照期间源文件发生变化：${source}`);
  }
  const targetHash = await hashFile(target);
  if (targetHash !== hash.digest('hex')) {
    throw new ConsistentBackupSnapshotError(`快照副本哈希不一致：${source}`);
  }
}

async function snapshotEntry(root: string, path: string, archivePath: string): Promise<BackupEntry> {
  const relativePath = relative(root, path).split(sep).join('/');
  if (relativePath !== archivePath) {
    throw new ConsistentBackupSnapshotError('快照文件路径与 Manifest 路径不一致。');
  }
  const info = await stat(path);
  return { path: archivePath, size: info.size, sha256: await hashFile(path) };
}

async function durableWrite(path: string, contents: Buffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  const handle = await open(temporaryPath, 'wx', 0o600);
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporaryPath, path);
  await syncDirectory(dirname(path));
}

async function syncFile(path: string): Promise<void> {
  const handle = await open(path, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function syncDirectory(path: string): Promise<void> {
  try {
    const handle = await open(path, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Node on Windows may not expose directory handles; each file was flushed before rename.
  }
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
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
      throw new ConsistentBackupSnapshotError(`快照包含不允许的链接或特殊文件：${path}`);
    }
  }
  return result;
}

function resolveWithin(root: string, relativePath: string): string {
  const resolvedRoot = resolve(root);
  const target = resolve(resolvedRoot, relativePath);
  if (target === resolvedRoot || !target.startsWith(`${resolvedRoot}${sep}`)) {
    throw new ConsistentBackupSnapshotError('快照路径超出了受控目录。');
  }
  return target;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    if (isMissingFile(error)) {
      return false;
    }
    throw error;
  }
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
