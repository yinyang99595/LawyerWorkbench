import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { defaultUiPreferences, HOME_MODULE_IDS } from '../../shared/ui-preferences';
import { UiPreferencesStore } from './ui-preferences-store';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

let root: string;
const reopen = () => new UiPreferencesStore(root, new WorkspaceMaintenanceGate());
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'plw-uiprefs-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('returns defaults before any write and persists merged patches across reopen', async () => {
  const store = reopen();
  expect(await store.get()).toEqual(defaultUiPreferences());
  const caseId = randomUUID();
  const updated = await store.update({
    table: { density: 'compact' },
    workspace: { railWidth: 420 },
    caseMemory: { [caseId]: { tab: 'documents', scrollY: 240, updatedAt: new Date().toISOString() } }
  });
  expect(updated.table.density).toBe('compact');
  expect(updated.workspace.railWidth).toBe(420);
  expect(updated.caseMemory[caseId]?.tab).toBe('documents');
  const reopened = await reopen().get();
  expect(reopened.table.density).toBe('compact');
  expect(reopened.workspace.railWidth).toBe(420);
  expect(reopened.caseMemory[caseId]?.scrollY).toBe(240);
  expect(reopened.home).toEqual(defaultUiPreferences().home);
  await expect(readFile(join(root, 'ui-preferences.json'), 'utf8')).resolves.toContain('"density": "compact"');
});

it('merges column widths per column and keeps untouched sections', async () => {
  const store = reopen();
  await store.update({ table: { columnWidths: { caseName: 260, status: 120 } } });
  const next = await store.update({ table: { columnWidths: { status: 140 } } });
  expect(next.table.columnWidths).toEqual({ caseName: 260, status: 140 });
});

it('rejects home layouts that drop modules and invalid patches', async () => {
  const store = reopen();
  await expect(store.update({ home: [{ id: 'timeline', size: 'wide', visible: true }] })).rejects.toThrow();
  await expect(store.update({ table: { density: 'ultra' } as never })).rejects.toThrow();
  await expect(store.update({ caseMemory: { 'not-a-uuid': { tab: 'overview', updatedAt: new Date().toISOString() } } })).rejects.toThrow();
  expect((await reopen().get()).home).toHaveLength(HOME_MODULE_IDS.length);
});

it('caps case memory at the most recently updated entries', async () => {
  const store = reopen();
  const memory: Record<string, { tab: 'overview'; updatedAt: string }> = {};
  const base = Date.now();
  for (let index = 0; index < 55; index++) {
    memory[randomUUID()] = { tab: 'overview', updatedAt: new Date(base + index * 1000).toISOString() };
  }
  const next = await store.update({ caseMemory: memory });
  expect(Object.keys(next.caseMemory)).toHaveLength(50);
  const kept = Object.values(next.caseMemory).map(entry => entry.updatedAt);
  expect(kept.every(value => value >= new Date(base + 5 * 1000).toISOString())).toBe(true);
});

it('falls back to defaults for malformed files without blocking later writes', async () => {
  await writeFile(join(root, 'ui-preferences.json'), '{ broken');
  expect(await reopen().get()).toEqual(defaultUiPreferences());
  const next = await reopen().update({ workspace: { auxCollapsed: true } });
  expect(next.workspace.auxCollapsed).toBe(true);
  expect((await reopen().get()).workspace.auxCollapsed).toBe(true);
});

it('resetHomeLayout restores the default order while keeping other sections', async () => {
  const store = reopen();
  await store.update({ home: [...defaultUiPreferences().home].reverse(), table: { density: 'compact' } });
  const next = await store.resetHomeLayout();
  expect(next.home).toEqual(defaultUiPreferences().home);
  expect(next.table.density).toBe('compact');
});