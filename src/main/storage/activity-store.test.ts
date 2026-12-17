import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ActivityStore, visitSchema } from './activity-store';
import { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

let root: string;
const reopen = () => new ActivityStore(root, new WorkspaceMaintenanceGate());
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'plw-activity-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('serializes overlapping visits with backup completion and reopens the newest six', async () => {
  const store = reopen();
  const visits = Array.from({ length: 8 }, (_, index) => ({ id: randomUUID(), type: index % 2 ? '案件' as const : '客户' as const }));
  const at = new Date().toISOString();
  await Promise.all([store.backup(at), ...visits.map(visit => store.recordVisit(visit)), store.recordVisit(visits[3])]);
  const result = await reopen().get();
  expect(result.visits).toEqual([3, 7, 6, 5, 4, 2].map(index => visits[index]));
  expect(result.backupAt).toBe(at);
  expect(await readFile(join(root, 'activity.json'), 'utf8')).not.toMatch(/案件|客户|name|title|notes/);
});

it('keeps a client and case with matching UUID separate', async () => {
  const id = randomUUID();
  const store = reopen();
  await store.recordVisit({ type: '案件', id });
  await store.recordVisit({ type: '客户', id });
  expect((await reopen().get()).visits).toHaveLength(2);
});

it.each(['{', '{"visits":[{"name":"x"}]}', '{"visits":[],"backupAt":"bad"}'])('ignores malformed metadata %s', async value => {
  await writeFile(join(root, 'activity.json'), value);
  expect((await reopen().get()).visits).toEqual([]);
  await reopen().recordVisit({ type: '案件', id: randomUUID() });
  expect((await reopen().get()).visits).toHaveLength(1);
});

it.each([{ type: '客户', id: 'bad' }, { type: '未知', id: randomUUID() }, { type: '案件', id: randomUUID(), title: 'x' }])('rejects invalid or sensitive visit data', input => {
  expect(visitSchema.safeParse(input).success).toBe(false);
});

it('retains the last valid timestamp when a later write is rejected', async () => {
  const store = reopen();
  const at = new Date().toISOString();
  await store.backup(at);
  await expect(store.backup('invalid')).rejects.toThrow();
  expect((await reopen().get()).backupAt).toBe(at);
});

it('persists greeting and version reads independently across restarts and upgrades', async () => {
  const old = reopen();
  await old.recordVisit({ id: randomUUID(), type: '案件' });
  expect((await reopen().get()).greetingSeen).toBeUndefined();
  await old.markRead('greeting', '0.1.0');
  expect(await reopen().get()).toMatchObject({ greetingSeen: true, noticeRead: undefined });
  await reopen().markRead('notice', '0.1.0');
  expect((await reopen().get()).noticeRead).not.toEqual('0.1.1');
  await reopen().markRead('notice', '0.1.1');
  const result = await reopen().get();
  expect(result).toMatchObject({ greetingSeen: true, noticeRead: '0.1.1' });
  expect(result.visits).toHaveLength(1);
});

it('persists the opt-in and clears the last check when disabled', async () => {
  const store = reopen();
  await store.setChecks(true);
  await store.checked();
  expect((await reopen().get()).checkOnStart).toBe(true);
  await store.setChecks(false);
  expect(await reopen().get()).toMatchObject({ checkOnStart: false, checkedAt: undefined });
});
