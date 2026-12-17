import { access, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import initSqlJs, { type BindParams, type Database } from 'sql.js';
import type { ApplicationLogger } from '../logging/logger';
import { MigrationService } from './migration-service';
import { TransactionService } from './transaction-service';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';

export type SqlParameter = string | number | null | Uint8Array;

export class DatabaseTransaction {
  public constructor(private readonly database: Database) {}

  public run(statement: string, parameters: BindParams = []): void {
    this.database.run(statement, parameters);
  }

  public select<T extends Record<string, SqlParameter>>(statement: string, parameters: BindParams = []): T[] {
    const result = this.database.exec(statement, parameters)[0];
    if (!result) {
      return [];
    }
    return result.values.map((values) => Object.fromEntries(result.columns.map((column, index) => [column, values[index]])) as T);
  }
}

export class DatabaseService {
  private database: Database | undefined;
  private schemaVersion = 0;
  private readonly transactions = new TransactionService();

  public constructor(
    private readonly databasePath: string,
    private readonly migrationService: MigrationService = new MigrationService(),
    private readonly logger?: ApplicationLogger,
    private readonly maintenanceGate: WorkspaceMaintenanceGate = new WorkspaceMaintenanceGate()
  ) {}

  public async initialize(): Promise<number> {
    return this.maintenanceGate.withShared(() => this.transactions.runExclusive(async () => {
      if (this.database) {
        return this.schemaVersion;
      }
      await mkdir(dirname(this.databasePath), { recursive: true });
      await recoverPendingWrite(this.databasePath);
      const SQLite = await getSqlite();
      const existingDatabase = await loadDatabaseFile(this.databasePath);
      const database = new SQLite.Database(existingDatabase);
      database.run('PRAGMA foreign_keys = ON');
      try {
        ensureIntegrity(database);
        const pendingMigrations = this.migrationService.getPending(database);
        if (existingDatabase && pendingMigrations.length > 0) {
          await createMigrationSafetyCopy(this.databasePath, this.migrationService.getCurrentVersion(database));
        }
        this.schemaVersion = this.migrationService.applyPending(database);
        this.database = database;
        await this.persistDatabase();
        if (pendingMigrations.length > 0) {
          await this.logger?.write('info', 'database_migrations_applied', String(pendingMigrations.length));
        }
        await this.logger?.write('info', 'database_initialized');
        return this.schemaVersion;
      } catch (error) {
        database.close();
        this.database = undefined;
        this.schemaVersion = 0;
        await this.logger?.write('error', 'database_initialization_failed', errorMessage(error));
        throw error;
      }
    }));
  }

  public async transaction<T>(operation: (transaction: DatabaseTransaction) => T): Promise<T> {
    return this.maintenanceGate.withShared(() => this.transactions.runExclusive(async () => {
      const database = this.requireDatabase();
      const preTransactionSnapshot = this.exportDatabase();
      database.run('BEGIN IMMEDIATE TRANSACTION');
      try {
        const result = operation(new DatabaseTransaction(database));
        database.run('COMMIT');
        await this.persistDatabase();
        return result;
      } catch (error) {
        try {
          database.run('ROLLBACK');
        } catch {
          await this.restoreInMemoryDatabase(preTransactionSnapshot);
        }
        await this.logger?.write('error', 'database_transaction_failed', errorMessage(error));
        throw error;
      }
    }));
  }

  public async read<T>(operation: (transaction: DatabaseTransaction) => T): Promise<T> {
    return this.maintenanceGate.withShared(() =>
      this.transactions.runExclusive(async () => operation(new DatabaseTransaction(this.requireDatabase())))
    );
  }

  public async createSnapshot(): Promise<Buffer> {
    return this.maintenanceGate.withShared(() => this.transactions.runExclusive(async () => this.exportDatabase()));
  }

  public async getSchemaVersion(): Promise<number> {
    return this.maintenanceGate.withShared(() => this.transactions.runExclusive(async () => this.schemaVersion));
  }

  public getMaintenanceGate(): WorkspaceMaintenanceGate {
    return this.maintenanceGate;
  }

  public async close(): Promise<void> {
    await this.transactions.runExclusive(async () => {
      this.database?.close();
      this.database = undefined;
      this.schemaVersion = 0;
    });
  }

  public static async validateFile(databasePath: string): Promise<void> {
    const contents = await loadDatabaseFile(databasePath);
    if (!contents) {
      throw new Error('备份中缺少 SQLite 数据库。');
    }
    await DatabaseService.validateContents(contents);
  }

  public static async validateContents(contents: Uint8Array): Promise<void> {
    const SQLite = await getSqlite();
    const database = new SQLite.Database(contents);
    try {
      database.run('PRAGMA foreign_keys = ON');
      ensureIntegrity(database);
    } finally {
      database.close();
    }
  }

  private requireDatabase(): Database {
    if (!this.database) {
      throw new Error('本地数据库尚未初始化。');
    }
    return this.database;
  }

  private async persistDatabase(): Promise<void> {
    await atomicWrite(this.databasePath, this.exportDatabase());
  }

  private exportDatabase(): Buffer {
    const database = this.requireDatabase();
    const snapshot = Buffer.from(database.export());
    // sql.js resets connection-level pragmas after export; re-enable foreign keys before accepting more work.
    database.run('PRAGMA foreign_keys = ON');
    return snapshot;
  }

  private async restoreInMemoryDatabase(snapshot: Buffer): Promise<void> {
    const previous = this.requireDatabase();
    const SQLite = await getSqlite();
    previous.close();
    this.database = new SQLite.Database(snapshot);
    this.database.run('PRAGMA foreign_keys = ON');
  }
}

// Retained for the existing Phase 1 bootstrap import.
export class DatabaseConnection extends DatabaseService {}

async function getSqlite() {
  return initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
}

function ensureIntegrity(database: Database): void {
  const result = database.exec('PRAGMA integrity_check')[0]?.values[0]?.[0];
  if (result !== 'ok') {
    throw new Error('SQLite 完整性检查未通过。');
  }
}

async function loadDatabaseFile(databasePath: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(databasePath));
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    throw error;
  }
}

async function recoverPendingWrite(databasePath: string): Promise<void> {
  const pendingPath = `${databasePath}.pending`;
  try {
    await access(databasePath);
    await rm(pendingPath, { force: true });
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error;
    }
    try {
      await rename(pendingPath, databasePath);
    } catch (pendingError) {
      if (!isMissingFile(pendingError)) {
        throw pendingError;
      }
    }
  }
}

async function atomicWrite(targetPath: string, contents: Buffer): Promise<void> {
  const pendingPath = `${targetPath}.pending`;
  await writeFile(pendingPath, contents, { mode: 0o600 });
  await rename(pendingPath, targetPath);
}

async function createMigrationSafetyCopy(databasePath: string, currentVersion: number): Promise<void> {
  const root = dirname(dirname(databasePath));
  const directory = join(root, 'backups', 'migration-safety');
  await mkdir(directory, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await copyFile(databasePath, join(directory, `workbench-v${currentVersion}-${stamp}.db`));
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown_error';
}
