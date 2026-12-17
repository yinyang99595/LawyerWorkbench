import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, link, mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import archiver from 'archiver';
import * as unzipper from 'unzipper';
import { SchemaVersionPolicy } from '../database/schema-version-policy';
import { appConfigurationSchema } from '../../shared/settings';
import { finishRestore, recoverPendingRestore, startRestore } from './restore-swap';
import { DatabaseService } from '../database/database-connection';
import type { ApplicationLogger } from '../logging/logger';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';
import {
  assertBackupEntryPath,
  getManifestSchemaVersion,
  parseBackupManifest,
  type BackupManifest
} from './backup-format';
import { ConsistentBackupSnapshotManager, type ConsistentBackupSnapshot } from './consistent-backup-snapshot';
import { LocalFileStorageService, type FileStorageService } from './file-storage-service';
import { readAttachmentRecordsFromContents, verifyAttachmentBackupEntries } from './workspace-attachment-integrity';

export type { BackupManifest } from './backup-format';

export type BackupFaultPoint =
  | 'RESTORE_STAGED'
  | 'RESTORE_SWAPPED'
  | 'SNAPSHOT_READY'
  | 'BEFORE_ARCHIVE_FINALIZE'
  | 'ARCHIVE_WRITTEN'
  | 'ARCHIVE_VERIFIED'
  | 'BEFORE_PUBLISH'
  | 'AFTER_PUBLISH';

export interface BackupServiceOptions {
  published?: (at: string) => Promise<void>;
  files?: FileStorageService;
  now?: () => Date;
  idFactory?: () => string;
  faultInjector?: (point: BackupFaultPoint, context: { snapshot?: ConsistentBackupSnapshot; temporaryPath?: string; finalPath?: string }) => Promise<void> | void;
  afterSnapshotFileCopied?: (source: string, target: string) => Promise<void> | void;
}

export interface BackupVerification {
  backupPath: string;
  manifest: BackupManifest;
}

export interface RestoreResult {
  restoredBackupPath: string;
  safetyBackupPath: string;
  restartRequired: true;
}

export class BackupService {
  private readonly dataRoot: string;
  private readonly backupDirectory: string;
  private readonly files: FileStorageService;
  private readonly snapshotManager: ConsistentBackupSnapshotManager;

  public constructor(
    dataRoot: string,
    private readonly database: DatabaseService,
    private readonly logger?: ApplicationLogger,
    private readonly maintenanceGate: WorkspaceMaintenanceGate = database.getMaintenanceGate(),
    private readonly options: BackupServiceOptions = {}
  ) {
    this.dataRoot = resolve(dataRoot);
    this.backupDirectory = join(this.dataRoot, 'backups');
    this.files = options.files ?? new LocalFileStorageService(join(this.dataRoot, 'files'), logger, maintenanceGate);
    this.snapshotManager = new ConsistentBackupSnapshotManager(
      this.dataRoot,
      database,
      this.files,
      maintenanceGate,
      logger,
      { afterFileCopied: options.afterSnapshotFileCopied }
    );
  }

  public async createBackup(): Promise<BackupVerification> {
    return this.createBackupInternal();
  }

  private async createBackupInternal(): Promise<BackupVerification> {
    await mkdir(this.backupDirectory, { recursive: true });
    const backupId = this.options.idFactory?.() ?? randomUUID();
    const createdAt = (this.options.now?.() ?? new Date()).toISOString();
    const snapshot = await this.createSnapshot({ backupId, createdAt });
    const timestamp = createdAt.replace(/[:.]/g, '-');
    const backupPath = join(this.backupDirectory, `PersonalLawyerWorkbench_Backup_${timestamp}_${backupId}.plwbackup`);
    const temporaryPath = join(this.backupDirectory, `.${backupId}.${randomUUID()}.plwbackup.tmp`);
    let published = false;

    try {
      await this.checkpoint('SNAPSHOT_READY', { snapshot, temporaryPath, finalPath: backupPath });
      await writeArchive(temporaryPath, snapshot, (point) => this.checkpoint(point, { snapshot, temporaryPath, finalPath: backupPath }));
      await syncFile(temporaryPath);
      await this.checkpoint('ARCHIVE_WRITTEN', { snapshot, temporaryPath, finalPath: backupPath });
      const verification = await this.verifyBackupInternal(temporaryPath);
      if (JSON.stringify(verification.manifest) !== JSON.stringify(snapshot.manifest)) {
        throw new Error('归档清单与快照不一致。');
      }
      await this.checkpoint('ARCHIVE_VERIFIED', { snapshot, temporaryPath, finalPath: backupPath });
      await this.checkpoint('BEFORE_PUBLISH', { snapshot, temporaryPath, finalPath: backupPath });
      await link(temporaryPath, backupPath);
      published = true;
      await syncDirectory(this.backupDirectory);
      await this.checkpoint('AFTER_PUBLISH', { snapshot, temporaryPath, finalPath: backupPath });
      await rm(temporaryPath, { force: true });
      await this.options.published?.(new Date().toISOString()).catch(() => this.logger?.write('warn', 'backup_time_not_saved').catch(() => undefined));
      void this.logger?.write('info', 'backup_created').catch(() => undefined);
      return { backupPath, manifest: verification.manifest };
    } catch (error) {
      await cleanupTemporaryArchive(temporaryPath);
      void this.logger?.write('error', 'backup_creation_failed', errorMessage(error)).catch(() => undefined);
      if (published) {
        throw new Error('备份已验证并发布，但发布后的收尾操作失败；正式备份仍然保留。');
      }
      throw new Error(`创建备份失败，未发布正式备份：${errorMessage(error)}`);
    } finally {
      await this.snapshotManager.discard(snapshot).catch(() => undefined);
    }
  }

  public async verifyBackup(backupPath: string): Promise<BackupVerification> {
    return this.maintenanceGate.withShared(() => this.verifyBackupInternal(backupPath));
  }

  private async verifyBackupInternal(backupPath: string): Promise<BackupVerification> {
    try {
      const archive = await unzipper.Open.file(backupPath);
      const files = archive.files.filter((entry) => entry.type === 'File');
      const manifestEntries = files.filter((entry) => entry.path === 'manifest.json');
      const manifestEntry = manifestEntries[0];
      if (files.length !== archive.files.length) throw new Error('备份包含未声明目录。');
      if (!manifestEntry || manifestEntries.length !== 1) {
        throw new Error('备份缺少完整性清单。');
      }
      const manifest = parseBackupManifest(JSON.parse((await streamToBuffer(manifestEntry.stream())).toString('utf8')));
      const legacy = 'formatVersion' in manifest;
      const archiveEntries = files.filter((entry) => entry.path !== 'manifest.json');
      const actualEntries = new Map(archiveEntries.map((entry) => [entry.path, entry]));
      if (archiveEntries.length !== actualEntries.size) {
        throw new Error('备份归档包含重复文件路径。');
      }
      if (new Set(manifest.entries.map((entry) => entry.path)).size !== manifest.entries.length) {
        throw new Error('备份清单包含重复文件。');
      }
      let databaseContents: Buffer | undefined;
      for (const expected of manifest.entries) {
        assertBackupEntryPath(expected.path, legacy);
        const actual = actualEntries.get(expected.path);
        if (!actual || actual.uncompressedSize !== expected.size) {
          throw new Error('备份文件列表与完整性清单不匹配。');
        }
        const contents = expected.path === 'database/workbench.db' || expected.path === 'config/settings.json'
          ? await streamToBuffer(actual.stream()) : undefined;
        const actualHash = contents ? hashBuffer(contents) : await hashStream(actual.stream());
        if (actualHash !== expected.sha256) {
          throw new Error('备份完整性校验失败。');
        }
        if (contents && expected.path === 'config/settings.json') {
          appConfigurationSchema.parse(JSON.parse(contents.toString('utf8')));
        } else if (contents) {
          databaseContents = contents;
        }
      }
      if (actualEntries.size !== manifest.entries.length || !actualEntries.has('database/workbench.db')) {
        throw new Error('备份包含未声明内容或缺少数据库。');
      }
      if (!databaseContents) {
        throw new Error('备份数据库无法读取。');
      }
      await DatabaseService.validateContents(databaseContents);
      if (!legacy) {
        const records = await readAttachmentRecordsFromContents(databaseContents);
        verifyAttachmentBackupEntries(records, manifest.entries);
      }
      return { backupPath, manifest };
    } catch {
      void this.logger?.write('warn', 'backup_verification_failed').catch(() => undefined);
      throw new Error('备份无法验证或已损坏。');
    }
  }

  public async restoreBackup(backupPath: string, confirmed: boolean, expected?: BackupManifest): Promise<RestoreResult> {
    if (!confirmed) throw new Error('恢复操作需要明确确认。');
    let failure: Error | undefined;
    try {
      return await this.maintenanceGate.withExclusive(async () => {
        try {
          return await this.restoreBackupInternal(backupPath, expected);
        } catch (error) {
          failure = error instanceof Error ? error : undefined;
          throw error;
        }
      });
    } catch (error) {
      // Nested database operations are tracked by the gate and may also reject.
      throw failure ?? error;
    }
  }

  private async restoreBackupInternal(backupPath: string, expected?: BackupManifest): Promise<RestoreResult> {
    const { manifest } = await this.verifyBackupInternal(backupPath);
    if (expected && JSON.stringify(manifest) !== JSON.stringify(expected)) {
      throw new Error('确认后备份内容发生变化，已取消恢复。');
    }
    const stage = join(this.dataRoot, '.restore-' + randomUUID());
    await mkdir(stage);
    let closed = false;
    try {
      await extractArchive(backupPath, stage, manifest);
      await this.checkpoint('RESTORE_STAGED', { temporaryPath: stage });
      await validateStage(stage, manifest);
      let safety: BackupVerification;
      try {
        safety = await this.createBackupInternal();
        await this.verifyBackupInternal(safety.backupPath);
      } catch {
        throw new Error('恢复前自动备份失败，已阻止覆盖。请检查磁盘空间、写入权限和附件完整性后重试。');
      }
      if ('workspaceId' in manifest && 'workspaceId' in safety.manifest && manifest.workspaceId !== safety.manifest.workspaceId) {
        throw new Error('所选备份属于其他工作区，已取消恢复。');
      }
      await this.database.close();
      closed = true;
      await startRestore(this.dataRoot, stage);
      await this.checkpoint('RESTORE_SWAPPED', {});
      await this.database.initialize();
      await finishRestore(this.dataRoot);
      if (expected) this.maintenanceGate.beginDraining();
      void this.logger?.write('info', 'backup_restored').catch(() => undefined);
      return { restoredBackupPath: backupPath, safetyBackupPath: safety.backupPath, restartRequired: true };
    } catch (error) {
      if (!closed) throw error;
      try {
        await this.database.close();
        await recoverPendingRestore(this.dataRoot);
        await this.database.initialize();
      } catch {
        this.maintenanceGate.beginDraining();
        throw new Error('回滚未完成，已停止工作区读写。请保留自动备份和恢复目录，关闭应用后重新启动。');
      }
      throw new Error('恢复失败，已回滚至恢复前的数据。');
    } finally {
      await rm(stage, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async createSnapshot(input: { backupId: string; createdAt: string }): Promise<ConsistentBackupSnapshot> {
    const token = this.maintenanceGate.currentToken();
    if (token?.mode === 'exclusive') {
      return this.snapshotManager.create(input);
    }
    return this.maintenanceGate.withExclusive(() => this.snapshotManager.create(input));
  }

  private async checkpoint(
    point: BackupFaultPoint,
    context: { snapshot?: ConsistentBackupSnapshot; temporaryPath?: string; finalPath?: string }
  ): Promise<void> {
    await this.options.faultInjector?.(point, context);
  }
}

async function writeArchive(
  path: string,
  snapshot: ConsistentBackupSnapshot,
  checkpoint: (point: 'BEFORE_ARCHIVE_FINALIZE') => Promise<void>
): Promise<void> {
  const archive = archiver('zip', { zlib: { level: 9 } });
  const output = createWriteStream(path, { flags: 'wx' });
  const finished = new Promise<void>((resolveFinished, rejectFinished) => {
    output.on('close', resolveFinished);
    output.on('error', rejectFinished);
    archive.on('error', rejectFinished);
  });
  archive.pipe(output);
  try {
    for (const entry of snapshot.manifest.entries) {
      assertBackupEntryPath(entry.path, false);
      archive.file(resolveWithin(snapshot.root, entry.path), { name: entry.path });
    }
    archive.append(JSON.stringify(snapshot.manifest), { name: 'manifest.json' });
    await checkpoint('BEFORE_ARCHIVE_FINALIZE');
    await archive.finalize();
    await finished;
  } catch (error) {
    archive.abort();
    output.destroy();
    await finished.catch(() => undefined);
    throw error;
  }
}

async function extractArchive(backupPath: string, stage: string, manifest: BackupManifest): Promise<void> {
  const archive = await unzipper.Open.file(backupPath);
  const allowed = new Set(manifest.entries.map(entry => entry.path));
  for (const entry of archive.files) {
    if (entry.path === 'manifest.json') continue;
    if (!allowed.delete(entry.path)) throw new Error('备份文件列表发生变化。');
    assertBackupEntryPath(entry.path, false);
    const target = mapArchivePath(stage, entry.path);
    await mkdir(dirname(target), { recursive: true });
    await pipeline(entry.stream(), createWriteStream(target, { flags: 'wx' }));
    await syncFile(target);
  }
  if (allowed.size) throw new Error('备份缺少文件。');
  for (const name of ['files', 'config']) await mkdir(join(stage, name), { recursive: true });
}

async function validateStage(stage: string, manifest: BackupManifest): Promise<void> {
  for (const entry of manifest.entries) {
    const path = mapArchivePath(stage, entry.path);
    const stream = createReadStream(path);
    if (await hashStream(stream) !== entry.sha256 || stream.bytesRead !== entry.size) {
      throw new Error('备份解压后完整性校验失败。');
    }
  }
  const path = join(stage, 'data', 'workbench.db');
  await DatabaseService.validateFile(path);
  const inspection = await new SchemaVersionPolicy().inspect(path);
  if (inspection.databaseSchemaVersion !== getManifestSchemaVersion(manifest) ||
      ('workspaceLayoutVersion' in manifest && manifest.workspaceLayoutVersion !== inspection.workspaceLayoutVersion)) {
    throw new Error('备份版本与数据库不一致。');
  }
  if ('formatVersion' in manifest) {
    verifyAttachmentBackupEntries(await readAttachmentRecordsFromContents(await readFile(path)), manifest.entries);
  }
}

function mapArchivePath(stagingRoot: string, archivePath: string): string {
  if (archivePath === 'database/workbench.db') {
    return resolveWithin(stagingRoot, 'data/workbench.db');
  }
  return resolveWithin(stagingRoot, archivePath);
}

async function hashStream(stream: Readable): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function hashBuffer(contents: Buffer): string {
  return createHash('sha256').update(contents).digest('hex');
}

function resolveWithin(root: string, relativePath: string): string {
  const resolvedRoot = resolve(root);
  const target = resolve(resolvedRoot, relativePath);
  if (target === resolvedRoot || !target.startsWith(`${resolvedRoot}${sep}`)) {
    throw new Error('备份恢复路径超出了数据目录。');
  }
  return target;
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
    // Windows may reject directory handles. The verified archive is flushed before publication.
  }
}

async function cleanupTemporaryArchive(path: string): Promise<void> {
  try {
    await rm(path, { force: true });
  } catch {
    try {
      await rename(path, `${path}.failed-${randomUUID()}`);
    } catch {
      // Leave the non-final .tmp name for manual inspection; it can never be mistaken for a formal backup.
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown_error';
}
