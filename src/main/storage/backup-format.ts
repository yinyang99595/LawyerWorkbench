import { z } from 'zod';

export const backupEntrySchema = z.object({
  path: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.number().int().nonnegative()
}).strict();

export const legacyBackupManifestSchema = z.object({
  formatVersion: z.literal(1),
  createdAt: z.string().datetime(),
  databaseSchemaVersion: z.number().int().nonnegative(),
  entries: z.array(backupEntrySchema).min(1)
}).strict();

export const backupManifestV2Schema = z.object({
  backupFormatVersion: z.literal(2),
  workspaceLayoutVersion: z.number().int().positive(),
  schemaVersion: z.number().int().nonnegative(),
  workspaceId: z.string().uuid(),
  backupId: z.string().uuid(),
  createdAt: z.string().datetime(),
  applicationVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  entries: z.array(backupEntrySchema).min(1)
}).strict();

export type BackupEntry = z.infer<typeof backupEntrySchema>;
export type LegacyBackupManifest = z.infer<typeof legacyBackupManifestSchema>;
export type BackupManifestV2 = z.infer<typeof backupManifestV2Schema>;
export type BackupManifest = LegacyBackupManifest | BackupManifestV2;

export function parseBackupManifest(value: unknown): BackupManifest {
  if (typeof value === 'object' && value !== null && 'backupFormatVersion' in value) {
    return backupManifestV2Schema.parse(value);
  }
  return legacyBackupManifestSchema.parse(value);
}

export function getManifestSchemaVersion(manifest: BackupManifest): number {
  return 'schemaVersion' in manifest ? manifest.schemaVersion : manifest.databaseSchemaVersion;
}

export function assertBackupEntryPath(path: string, legacy: boolean): void {
  if (
    path.includes('\\') ||
    path.startsWith('/') ||
    path.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new Error('备份包含不安全的文件路径。');
  }
  if (legacy) {
    if (!(path === 'database/workbench.db' || path === 'config/settings.json' || path.startsWith('files/'))) {
      throw new Error('旧版备份包含不允许的文件路径。');
    }
    return;
  }
  if (
    path === 'database/workbench.db' ||
    path === 'config/settings.json' ||
    /^files\/objects\/[a-f0-9]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(path) ||
    /^files\/\.trash\/[a-f0-9]{64}$/.test(path)
  ) {
    return;
  }
  throw new Error('备份文件路径不在业务数据 allowlist 中。');
}
