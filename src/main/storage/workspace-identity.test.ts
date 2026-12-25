import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APPLICATION_VERSION } from '../../shared/application-identity';
import { WorkspaceIdentityError, WorkspaceIdentityStore } from './workspace-identity';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('WorkspaceIdentityStore', () => {
  it('writes matching marker and locator files with checksums', async () => {
    const root = await temporaryRoot();
    const locatorPath = join(root, 'bootstrap', 'locator.json');
    const dataRoot = join(root, 'workspace');
    const store = new WorkspaceIdentityStore();

    const marker = await store.createMarker({ dataRoot, environment: 'test', schemaVersion: 8 });
    await store.writeLocator(locatorPath, marker, dataRoot);

    const reloadedMarker = await store.readMarker(dataRoot);
    const locator = await store.readLocator(locatorPath);
    expect(reloadedMarker).toMatchObject({ workspaceId: marker.workspaceId, environment: 'test', schemaVersion: 8 });
    expect(locator).toMatchObject({ workspaceId: marker.workspaceId, environment: 'test', dataRoot });
    store.assertLocatorMatches(locator!, reloadedMarker!, dataRoot);
  });

  it('rejects a damaged marker instead of guessing', async () => {
    const root = await temporaryRoot();
    const dataRoot = join(root, 'workspace');
    const store = new WorkspaceIdentityStore();
    await store.createMarker({ dataRoot, environment: 'test', schemaVersion: 8 });
    const path = store.getMarkerPath(dataRoot);
    const marker = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    marker.workspaceId = 'changed';
    await writeFile(path, JSON.stringify(marker), 'utf8');

    await expect(store.readMarker(dataRoot)).rejects.toBeInstanceOf(WorkspaceIdentityError);
  });

  it('keeps lastWriterVersion diagnostic while updating the schema version', async () => {
    const root = await temporaryRoot();
    const dataRoot = join(root, 'workspace');
    const store = new WorkspaceIdentityStore();
    await store.createMarker({ dataRoot, environment: 'test', schemaVersion: 0 });

    const updated = await store.updateMarkerVersions(dataRoot, 8);
    expect(updated).toMatchObject({ schemaVersion: 8, lastWriterVersion: APPLICATION_VERSION, minimumReaderVersion: APPLICATION_VERSION });
  });
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'plw-identity-'));
  roots.push(root);
  return root;
}
