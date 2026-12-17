import type { Database } from 'sql.js';
import { migrations, type Migration } from './migrations';

export class MigrationService {
  public constructor(private readonly availableMigrations: readonly Migration[] = migrations) {
    validateMigrations(availableMigrations);
  }

  public getPending(database: Database): Migration[] {
    this.ensureMigrationTable(database);
    const appliedVersions = new Set(
      database.exec('SELECT version FROM schema_migrations')[0]?.values.map(([version]) => Number(version)) ?? []
    );
    return [...this.availableMigrations].filter((migration) => !appliedVersions.has(migration.version));
  }

  public applyPending(database: Database): number {
    const pending = this.getPending(database);
    if (pending.length === 0) {
      return this.getCurrentVersion(database);
    }

    database.run('BEGIN IMMEDIATE TRANSACTION');
    try {
      for (const migration of pending) {
        migration.up(database);
        database.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [
          migration.version,
          migration.name,
          new Date().toISOString()
        ]);
      }
      database.run('COMMIT');
    } catch (error) {
      database.run('ROLLBACK');
      throw error;
    }

    return this.getCurrentVersion(database);
  }

  public getCurrentVersion(database: Database): number {
    this.ensureMigrationTable(database);
    const value = database.exec('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')[0]?.values[0]?.[0];
    return Number(value ?? 0);
  }

  private ensureMigrationTable(database: Database): void {
    database.run(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
  }
}

export function validateMigrations(availableMigrations: readonly Migration[]): void {
  const versions = availableMigrations.map((migration) => migration.version);
  const names = availableMigrations.map((migration) => migration.name);
  if (versions.some((version) => !Number.isInteger(version) || version < 1)) {
    throw new Error('迁移版本必须是从 1 开始的正整数。');
  }
  if (new Set(versions).size !== versions.length) {
    throw new Error('迁移版本不能重复。');
  }
  if (names.some((name) => name.trim().length === 0) || new Set(names).size !== names.length) {
    throw new Error('迁移名称不能为空或重复。');
  }
  for (let index = 0; index < versions.length; index += 1) {
    if (versions[index] !== index + 1) {
      throw new Error('迁移必须从版本 1 开始连续并按升序注册。');
    }
  }
}
