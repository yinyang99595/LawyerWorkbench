import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import initSqlJs from 'sql.js';
import { afterEach, describe, expect, it } from 'vitest';
import { DataRootResolutionError, DataRootResolver } from './data-root-resolver';
import { WorkspaceIdentityStore } from './workspace-identity';
import type { WorkspacePathSafetyPolicy } from './workspace-path-safety';

const roots: string[] = [];
const pathSafety: WorkspacePathSafetyPolicy = {
  validateExisting: async (path) => resolve(path),
  validateForCreation: async (path) => resolve(path)
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('DataRootResolver', () => {
  it('does not create a blank database before explicit initialization confirmation', async () => {
    const fixture = await createFixture();
    const resolution = await fixture.resolver.resolve();

    expect(resolution).toMatchObject({ status: 'confirmation-required', action: 'initialize', schemaVersion: 0 });
    await expect(pathExists(join(fixture.currentRoot, 'data', 'workbench.db'))).resolves.toBe(false);

    const ready = await fixture.resolver.confirm(expectConfirmation(resolution));
    expect(ready.identity.schemaVersion).toBe(0);
    await expect(pathExists(join(fixture.currentRoot, 'data', 'workbench.db'))).resolves.toBe(false);
  });

  it('requires confirmation before adopting one legacy workspace', async () => {
    const fixture = await createFixture();
    await writeDatabase(fixture.currentRoot, 8);

    const resolution = await fixture.resolver.resolve();
    expect(resolution).toMatchObject({ status: 'confirmation-required', action: 'adopt', schemaVersion: 8 });
    const ready = await fixture.resolver.confirm(expectConfirmation(resolution));
    expect(ready.identity).toMatchObject({ schemaVersion: 8, environment: 'test' });
    expect(await fixture.store.readLocator(fixture.locatorPath)).toMatchObject({ workspaceId: ready.identity.workspaceId });
  });

  it('discovers one valid workspace from the explicit historical directory list', async () => {
    const fixture = await createFixture();
    const historical = join(fixture.root, 'historical');
    fixture.options.historicalDataPaths.push(historical);
    await writeDatabase(historical, 8);

    await expect(fixture.resolver.resolve()).resolves.toMatchObject({
      status: 'confirmation-required',
      action: 'adopt',
      dataRoot: resolve(historical),
      schemaVersion: 8
    });
  });

  it('resumes safely when a confirmed schema-zero marker exists but locator and database do not', async () => {
    const fixture = await createFixture();
    const marker = await fixture.store.createMarker({ dataRoot: fixture.currentRoot, environment: 'test', schemaVersion: 0 });

    const resolution = await fixture.resolver.resolve();
    expect(resolution).toMatchObject({ status: 'confirmation-required', action: 'adopt', schemaVersion: 0 });
    const ready = await fixture.resolver.confirm(expectConfirmation(resolution));
    expect(ready.identity.workspaceId).toBe(marker.workspaceId);
    await expect(pathExists(join(fixture.currentRoot, 'data', 'workbench.db'))).resolves.toBe(false);
  });

  it('blocks when multiple valid workspaces exist', async () => {
    const fixture = await createFixture();
    const historical = join(fixture.root, 'historical');
    fixture.options.historicalDataPaths.push(historical);
    await writeDatabase(fixture.currentRoot, 8);
    await writeDatabase(historical, 8);

    await expect(fixture.resolver.resolve()).rejects.toThrow('2 个有效工作区');
  });

  it('uses a valid locator and matching marker without creating another workspace', async () => {
    const fixture = await createFixture();
    await writeDatabase(fixture.currentRoot, 8);
    const marker = await fixture.store.createMarker({ dataRoot: fixture.currentRoot, environment: 'test', schemaVersion: 8 });
    await fixture.store.writeLocator(fixture.locatorPath, marker, fixture.currentRoot);

    await expect(fixture.resolver.resolve()).resolves.toMatchObject({
      status: 'ready',
      dataRoot: resolve(fixture.currentRoot),
      identity: { workspaceId: marker.workspaceId }
    });
  });

  it('blocks on a damaged locator instead of discovering another path', async () => {
    const fixture = await createFixture();
    await mkdir(join(fixture.root, 'bootstrap'), { recursive: true });
    await writeFile(fixture.locatorPath, '{bad json', 'utf8');
    await writeDatabase(fixture.currentRoot, 8);

    await expect(fixture.resolver.resolve()).rejects.toThrow('工作区定位文件已损坏');
  });

  it('blocks when PLW_DATA_DIR conflicts with the locator', async () => {
    const fixture = await createFixture();
    const overridePath = join(fixture.root, 'override');
    await writeDatabase(fixture.currentRoot, 8);
    const marker = await fixture.store.createMarker({ dataRoot: fixture.currentRoot, environment: 'test', schemaVersion: 8 });
    await fixture.store.writeLocator(fixture.locatorPath, marker, fixture.currentRoot);
    fixture.options.overridePath = overridePath;

    await expect(fixture.resolver.resolve()).rejects.toThrow('PLW_DATA_DIR');
  });

  it('blocks when locator and workspace marker identities do not match', async () => {
    const fixture = await createFixture();
    await writeDatabase(fixture.currentRoot, 8);
    const marker = await fixture.store.createMarker({ dataRoot: fixture.currentRoot, environment: 'test', schemaVersion: 8 });
    const otherRoot = join(fixture.root, 'other');
    const otherMarker = await fixture.store.createMarker({ dataRoot: otherRoot, environment: 'test', schemaVersion: 0 });
    await fixture.store.writeLocator(fixture.locatorPath, otherMarker, fixture.currentRoot);

    expect(otherMarker.workspaceId).not.toBe(marker.workspaceId);
    await expect(fixture.resolver.resolve()).rejects.toThrow('定位文件与工作区身份不一致');
  });

  it('blocks a workspace from another environment', async () => {
    const fixture = await createFixture();
    await writeDatabase(fixture.currentRoot, 8);
    await fixture.store.createMarker({ dataRoot: fixture.currentRoot, environment: 'production', schemaVersion: 8 });

    await expect(fixture.resolver.resolve()).rejects.toThrow('正式环境');
  });

  it('blocks an unrecognized business footprint rather than replacing it', async () => {
    const fixture = await createFixture();
    await mkdir(join(fixture.currentRoot, 'data'), { recursive: true });

    await expect(fixture.resolver.resolve()).rejects.toBeInstanceOf(DataRootResolutionError);
  });
});

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'plw-resolver-'));
  roots.push(root);
  const currentRoot = join(root, 'current');
  const locatorPath = join(root, 'bootstrap', 'locator.json');
  const store = new WorkspaceIdentityStore();
  const options = {
    environment: 'test' as const,
    currentUserDataPath: currentRoot,
    locatorPath,
    historicalDataPaths: [] as string[],
    identityStore: store,
    pathSafety
  };
  const resolver = new DataRootResolver(options);
  return { root, currentRoot, locatorPath, store, options, resolver };
}

async function writeDatabase(root: string, schemaVersion: number): Promise<void> {
  const SQLite = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
  const database = new SQLite.Database();
  database.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  database.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [schemaVersion, `version-${schemaVersion}`, new Date().toISOString()]);
  const directory = join(root, 'data');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'workbench.db'), Buffer.from(database.export()));
  database.close();
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await import('node:fs/promises').then(({ access }) => access(path));
    return true;
  } catch {
    return false;
  }
}

function expectConfirmation(value: Awaited<ReturnType<DataRootResolver['resolve']>>) {
  if (value.status !== 'confirmation-required') {
    throw new Error('expected confirmation');
  }
  return value;
}
