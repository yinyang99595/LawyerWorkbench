import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseConnection } from '../database/database-connection';
import { LocalFileStorageService } from './file-storage-service';
import { WorkspaceGateDrainingError, WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('WorkspaceMaintenanceGate persistence integration', () => {
  it('waits for an upload lifecycle and permits internal database and file calls under maintenance', async () => {
    const fixture = await createFixture();
    const events: string[] = [];
    let releaseUpload!: () => void;
    const barrier = new Promise<void>((resolve) => { releaseUpload = resolve; });
    const upload = fixture.gate.withShared(async () => {
      await fixture.files.stageFromPath(fixture.sourcePath, 'text/plain');
      events.push('file-copy-complete');
      await barrier;
      events.push('upload-token-release');
    });
    await waitFor(() => events.includes('file-copy-complete'));
    const maintenance = fixture.gate.withExclusive(async (token) => {
      expect(token.mode).toBe('exclusive');
      await fixture.database.read((tx) => tx.select('SELECT 1 AS value'));
      await fixture.files.listStoredRelativePaths();
      events.push('maintenance');
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(events).toEqual(['file-copy-complete']);

    releaseUpload();
    await Promise.all([upload, maintenance]);
    expect(events).toEqual(['file-copy-complete', 'upload-token-release', 'maintenance']);
    await fixture.database.close();
  });

  it('rejects new database and file operations after draining begins', async () => {
    const fixture = await createFixture();
    fixture.gate.beginDraining();

    await expect(fixture.database.read((tx) => tx.select('SELECT 1'))).rejects.toBeInstanceOf(WorkspaceGateDrainingError);
    await expect(fixture.files.exists('objects/aa/80af49dc-6c14-4913-aa5a-d12561e716ca')).rejects.toBeInstanceOf(WorkspaceGateDrainingError);
    await fixture.gate.waitForIdle();
    await fixture.database.close();
  });
});

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'plw-gate-integration-'));
  roots.push(root);
  const gate = new WorkspaceMaintenanceGate();
  const database = new DatabaseConnection(join(root, 'data', 'workbench.db'), undefined, undefined, gate);
  const files = new LocalFileStorageService(join(root, 'files'), undefined, gate);
  const sourcePath = join(root, 'source.txt');
  await writeFile(sourcePath, 'upload');
  await database.initialize();
  await files.ensureRecoveryReady();
  return { gate, database, files, sourcePath };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('condition not reached');
}
