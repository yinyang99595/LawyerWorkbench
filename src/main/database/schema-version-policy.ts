import { readFile } from 'node:fs/promises';
import initSqlJs from 'sql.js';
import {
  APPLICATION_VERSION,
  CURRENT_SCHEMA_VERSION,
  WORKSPACE_LAYOUT_VERSION
} from '../../shared/application-identity';
import type { WorkspaceIdentity } from '../storage/workspace-identity';
import { migrations, type Migration } from './migrations';
import { validateMigrations } from './migration-service';

export type SchemaCompatibility = 'new-workspace' | 'compatible' | 'upgrade-required';

export interface SchemaInspection {
  compatibility: SchemaCompatibility;
  databaseSchemaVersion: number;
  maximumSupportedSchemaVersion: number;
  workspaceLayoutVersion: number;
  minimumReaderVersion: string;
  lastWriterVersion: string;
}

export class SchemaVersionPolicyError extends Error {}

export class SchemaVersionPolicy {
  public readonly maximumSupportedSchemaVersion: number;

  public constructor(private readonly availableMigrations: readonly Migration[] = migrations) {
    validateMigrations(availableMigrations);
    this.maximumSupportedSchemaVersion = availableMigrations.at(-1)?.version ?? 0;
    if (this.maximumSupportedSchemaVersion !== CURRENT_SCHEMA_VERSION) {
      throw new SchemaVersionPolicyError('程序声明的最大 Schema 版本与 Migration 注册表不一致。');
    }
  }

  public async inspect(databasePath: string, identity?: WorkspaceIdentity): Promise<SchemaInspection> {
    this.assertWorkspaceCompatibility(identity);
    let contents: Buffer;
    try {
      contents = await readFile(databasePath);
    } catch (error) {
      if (isMissingFile(error) && (!identity || identity.schemaVersion === 0)) {
        return this.result('new-workspace', 0, identity);
      }
      if (isMissingFile(error)) {
        throw new SchemaVersionPolicyError('workspace.json 声明已有数据库，但 workbench.db 不存在。');
      }
      throw error;
    }

    if (contents.length < 16 || contents.subarray(0, 16).toString('binary') !== 'SQLite format 3\u0000') {
      throw new SchemaVersionPolicyError('workbench.db 不是有效的 SQLite 数据库。');
    }

    const SQLite = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
    const database = new SQLite.Database(contents);
    try {
      const table = database.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")[0];
      if (!table) {
        throw new SchemaVersionPolicyError('现有数据库缺少 schema_migrations，已拒绝写入。');
      }
      const rows = database.exec('SELECT version, name FROM schema_migrations ORDER BY version ASC')[0]?.values ?? [];
      if (rows.length === 0) {
        throw new SchemaVersionPolicyError('schema_migrations 为空，已拒绝写入。');
      }
      const applied = rows.map(([version, name]) => ({ version: Number(version), name: String(name) }));
      const currentVersion = applied.at(-1)?.version ?? 0;
      if (currentVersion > this.maximumSupportedSchemaVersion) {
        throw new SchemaVersionPolicyError(
          `数据库 Schema ${currentVersion} 高于当前程序支持的 ${this.maximumSupportedSchemaVersion}，已禁止旧程序写入。`
        );
      }
      for (let index = 0; index < applied.length; index += 1) {
        const actual = applied[index];
        const expected = this.availableMigrations[index];
        if (!actual || !expected || actual.version !== expected.version || actual.name !== expected.name) {
          throw new SchemaVersionPolicyError(`已应用 Migration 历史在版本 ${index + 1} 处不完整或名称不匹配。`);
        }
      }
      if (applied.length !== currentVersion) {
        throw new SchemaVersionPolicyError('已应用 Migration 历史存在版本缺口。');
      }
      if (identity && identity.schemaVersion !== 0 && identity.schemaVersion !== currentVersion) {
        throw new SchemaVersionPolicyError('workspace.json 的 schemaVersion 与数据库不一致。');
      }
      return this.result(
        currentVersion === this.maximumSupportedSchemaVersion ? 'compatible' : 'upgrade-required',
        currentVersion,
        identity
      );
    } finally {
      database.close();
    }
  }

  private assertWorkspaceCompatibility(identity: WorkspaceIdentity | undefined): void {
    if (!identity) {
      return;
    }
    if (identity.workspaceLayoutVersion > WORKSPACE_LAYOUT_VERSION) {
      throw new SchemaVersionPolicyError('工作区布局版本高于当前程序支持范围。');
    }
    if (compareVersions(identity.minimumReaderVersion, APPLICATION_VERSION) > 0) {
      throw new SchemaVersionPolicyError(
        `工作区最低读取版本为 ${identity.minimumReaderVersion}，当前程序 ${APPLICATION_VERSION} 不得写入。`
      );
    }
  }

  private result(
    compatibility: SchemaCompatibility,
    databaseSchemaVersion: number,
    identity: WorkspaceIdentity | undefined
  ): SchemaInspection {
    return {
      compatibility,
      databaseSchemaVersion,
      maximumSupportedSchemaVersion: this.maximumSupportedSchemaVersion,
      workspaceLayoutVersion: identity?.workspaceLayoutVersion ?? WORKSPACE_LAYOUT_VERSION,
      minimumReaderVersion: identity?.minimumReaderVersion ?? APPLICATION_VERSION,
      lastWriterVersion: identity?.lastWriterVersion ?? APPLICATION_VERSION
    };
  }
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split('.').map(Number);
  const rightParts = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
