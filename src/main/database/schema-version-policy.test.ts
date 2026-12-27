import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import initSqlJs from 'sql.js';
import { afterEach, describe, expect, it } from 'vitest';
import { APPLICATION_ID, PACKAGE_NAME, PRODUCT_NAME } from '../../shared/application-identity';
import type { WorkspaceIdentity } from '../storage/workspace-identity';
import { MigrationService } from './migration-service';
import { migrations, type Migration } from './migrations';
import { SchemaVersionPolicy, SchemaVersionPolicyError } from './schema-version-policy';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('SchemaVersionPolicy', () => {
  it('accepts the complete current migration history', async () => {
    const path = await createDatabase(migrations);

    await expect(new SchemaVersionPolicy().inspect(path, identity())).resolves.toMatchObject({
      compatibility: 'compatible',
      databaseSchemaVersion: 11,
      maximumSupportedSchemaVersion: 11,
      lastWriterVersion: '0.1.0'
    });
  });

  it('rejects schema 12 without changing a byte of the database', async () => {
    const versionTwelve: Migration = { version: 12, name: 'future_schema', up: () => undefined };
    const path = await createDatabase([...migrations, versionTwelve]);
    const before = await readFile(path);

    await expect(new SchemaVersionPolicy().inspect(path, { ...identity(), schemaVersion: 12 }))
      .rejects.toThrow('高于当前程序支持');
    expect(await readFile(path)).toEqual(before);
  });

  it('rejects missing or renamed applied migrations', async () => {
    const missingPath = await createDatabase([migrations[0]!, migrations[2]!]);
    const renamed = migrations.map((migration) => migration.version === 4 ? { ...migration, name: 'renamed_clients' } : migration);
    const renamedPath = await createDatabase(renamed);

    await expect(new SchemaVersionPolicy().inspect(missingPath)).rejects.toThrow('不完整或名称不匹配');
    await expect(new SchemaVersionPolicy().inspect(renamedPath)).rejects.toThrow('不完整或名称不匹配');
  });

  it('rejects higher layout and minimum reader versions', async () => {
    const path = await createDatabase(migrations);

    await expect(new SchemaVersionPolicy().inspect(path, { ...identity(), workspaceLayoutVersion: 2 }))
      .rejects.toThrow('布局版本');
    await expect(new SchemaVersionPolicy().inspect(path, { ...identity(), minimumReaderVersion: '99.0.0' }))
      .rejects.toThrow('最低读取版本');
  });

  it('validates migration order, continuity, unique versions and unique names', () => {
    const first = migrations[0]!;
    const second = migrations[1]!;

    expect(() => new MigrationService([second, first])).toThrow('连续并按升序');
    expect(() => new MigrationService([first, { ...second, version: 1 }])).toThrow('版本不能重复');
    expect(() => new MigrationService([first, { ...second, name: first.name }])).toThrow('名称不能为空或重复');
    expect(() => new MigrationService([first, { ...second, version: 3 }])).toThrow('连续并按升序');
  });

  it('treats a missing database as new only when workspace schema is zero', async () => {
    const root = await temporaryRoot();
    const path = join(root, 'missing.db');

    await expect(new SchemaVersionPolicy().inspect(path, { ...identity(), schemaVersion: 0 }))
      .resolves.toMatchObject({ compatibility: 'new-workspace', databaseSchemaVersion: 0 });
    await expect(new SchemaVersionPolicy().inspect(path, identity())).rejects.toBeInstanceOf(SchemaVersionPolicyError);
  });
});

async function createDatabase(appliedMigrations: readonly Migration[]): Promise<string> {
  const root = await temporaryRoot();
  const path = join(root, 'data', 'workbench.db');
  await mkdir(join(root, 'data'), { recursive: true });
  const SQLite = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
  const database = new SQLite.Database();
  database.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  for (const migration of appliedMigrations) {
    database.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [
      migration.version,
      migration.name,
      new Date().toISOString()
    ]);
  }
  await writeFile(path, Buffer.from(database.export()));
  database.close();
  return path;
}

function identity(): WorkspaceIdentity {
  const now = new Date().toISOString();
  return {
    identityFormatVersion: 1,
    workspaceId: '4e4d1544-44e1-47e5-b46f-7a3fded1e467',
    applicationId: APPLICATION_ID,
    packageName: PACKAGE_NAME,
    productName: PRODUCT_NAME,
    environment: 'test',
    workspaceLayoutVersion: 1,
    schemaVersion: 11,
    minimumReaderVersion: '0.1.0',
    lastWriterVersion: '0.1.0',
    createdAt: now,
    updatedAt: now,
    checksum: '0'.repeat(64)
  };
}

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'plw-schema-policy-'));
  roots.push(root);
  return root;
}
