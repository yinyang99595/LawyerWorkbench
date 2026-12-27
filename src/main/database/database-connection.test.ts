import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseConnection } from './database-connection';
import { MigrationService } from './migration-service';
import type { Migration } from './migrations';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('DatabaseConnection', () => {
  it('initializes the database and can initialize the same file again', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-database-'));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, 'data', 'workbench.db');

    const firstConnection = new DatabaseConnection(databasePath);
    expect(await firstConnection.initialize()).toBe(11);
    await firstConnection.close();

    const secondConnection = new DatabaseConnection(databasePath);
    expect(await secondConnection.initialize()).toBe(11);
    await secondConnection.close();
  });

  it('applies only pending migrations and keeps a pre-migration safety copy', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-migration-'));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, 'data', 'workbench.db');
    const firstMigration: Migration = { version: 1, name: 'create_alpha', up: (database) => database.run('CREATE TABLE alpha (id TEXT PRIMARY KEY)') };
    const secondMigration: Migration = { version: 2, name: 'create_beta', up: (database) => database.run('CREATE TABLE beta (id TEXT PRIMARY KEY)') };

    const original = new DatabaseConnection(databasePath, new MigrationService([firstMigration]));
    expect(await original.initialize()).toBe(1);
    await original.close();

    const upgraded = new DatabaseConnection(databasePath, new MigrationService([firstMigration, secondMigration]));
    expect(await upgraded.initialize()).toBe(2);
    expect(await upgraded.read((transaction) => transaction.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", ['beta']
    ))).toEqual([{ name: 'beta' }]);
    await upgraded.close();

    expect(await (await import('node:fs/promises')).readdir(join(directory, 'backups', 'migration-safety'))).toHaveLength(1);
  });

  it('commits valid transactions and rolls back failed foreign-key writes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-transaction-'));
    temporaryDirectories.push(directory);
    const database = new DatabaseConnection(join(directory, 'data', 'workbench.db'));
    await database.initialize();
    expect(await database.read((transaction) => transaction.select<{ foreign_keys: number }>('PRAGMA foreign_keys'))).toEqual([{ foreign_keys: 1 }]);
    await database.transaction((transaction) => {
      transaction.run('CREATE TABLE parents (id TEXT PRIMARY KEY)');
      transaction.run('CREATE TABLE children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id))');
      transaction.run('INSERT INTO parents (id) VALUES (?)', ['parent-1']);
    });

    await expect(database.transaction((transaction) => {
      transaction.run('INSERT INTO children (id, parent_id) VALUES (?, ?)', ['child-1', 'missing-parent']);
    })).rejects.toThrow();
    expect(await database.read((transaction) => transaction.select<{ count: number }>('SELECT COUNT(*) AS count FROM children'))).toEqual([{ count: 0 }]);
    await database.close();
  });
});
