import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { DatabaseConnection } from '../database/database-connection';
import { UiPreferencesStore } from '../storage/ui-preferences-store';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { TaskCalendarService } from './task-calendar-service';
import { TaskDraftService } from './task-draft-service';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'plw-task-draft-')); roots.push(root);
  const path = join(root, 'data', 'workbench.db');
  const database = new DatabaseConnection(path); expect(await database.initialize()).toBe(11);
  const uiPrefs = new UiPreferencesStore(root, new WorkspaceMaintenanceGate());
  const drafts = new TaskDraftService(database, uiPrefs);
  const tasks = new TaskCalendarService(database);
  return { root, path, database, uiPrefs, drafts, tasks };
}

const taskPayload = (title: string) => ({ title, caseId: null, status: '待处理' as const, priority: '普通' as const, dueDate: null, description: null, notes: null, sourceType: null, sourceId: null });

it('migrates 61 legacy drafts idempotently, clears the old location, and keeps stable ids', async () => {
  const ctx = await setup();
  try {
    const legacy = Object.fromEntries(Array.from({ length: 61 }, (_, index) => [`legacy-${String(index).padStart(2, '0')}`, {
      title: `旧版草稿 ${index}`, caseId: null, dueDate: null, updatedAt: '2026-12-26T12:00:00.000Z'
    }]));
    await ctx.uiPrefs.update({ taskDrafts: legacy });
    expect(Object.keys((await ctx.uiPrefs.get()).taskDrafts)).toHaveLength(61);

    const first = await ctx.drafts.list();
    expect(first).toHaveLength(61);
    const ids = new Map(first.map(draft => [draft.key, draft.id]));
    expect(new Set(first.map(draft => draft.id)).size).toBe(61);
    expect(Object.keys((await ctx.uiPrefs.get()).taskDrafts)).toHaveLength(0);
    expect(await readFile(join(ctx.root, 'ui-preferences.json'), 'utf8')).not.toContain('旧版草稿');

    // 重复迁移/重开：不新增、不改 ID。
    const replay = new TaskDraftService(ctx.database, ctx.uiPrefs);
    expect((await replay.list()).map(draft => [draft.key, draft.id])).toEqual(first.map(draft => [draft.key, draft.id]));

    // 消费升级上来的旧草稿；若旧备份被重复迁入，重复提交仍返回同一任务，不生成第二条。
    const source = first.find(draft => draft.key === 'legacy-00')!;
    const created = await ctx.tasks.createTaskFromDraft({ ...taskPayload(source.title), draftKey: source.key, draftId: source.id });
    expect(await ctx.drafts.list()).toHaveLength(60);
    await ctx.uiPrefs.update({ taskDrafts: { 'legacy-00': legacy['legacy-00'] } });
    const restored = new TaskDraftService(ctx.database, ctx.uiPrefs);
    const reimported = await restored.get({ key: 'legacy-00' });
    expect(reimported?.id).toBe(source.id);
    const repeated = await ctx.tasks.createTaskFromDraft({ ...taskPayload(source.title), draftKey: source.key, draftId: source.id });
    expect(repeated.id).toBe(created.id);
    expect(await restored.get({ key: 'legacy-00' })).toBeNull();
    const all = await ctx.tasks.listTasks({ query: '', scope: 'all', sortBy: 'createdAt', sortDirection: 'desc', limit: 50, offset: 0 });
    expect(all.items.filter(task => task.title === source.title)).toHaveLength(1);
    expect(ids.size).toBe(61);
  } finally { await ctx.database.close(); }
});

it('stores more than 60 drafts in the database and survives preferences reset and reopen', async () => {
  const ctx = await setup();
  try {
    let firstId: string | null = null;
    for (let index = 0; index < 61; index++) {
      const saved = await ctx.drafts.save({ key: `draft-${index}`, id: null, title: `第 ${index + 1} 份草稿  `, caseId: null, dueDate: index === 60 ? '2026-12-31' : null });
      if (index === 0) firstId = saved.id;
    }
    // 同一 key 后续不传 id 也保持原稳定标识。
    const updated = await ctx.drafts.save({ key: 'draft-0', title: '第 1 份草稿 已修改', caseId: null, dueDate: null });
    expect(updated.id).toBe(firstId);
    await ctx.uiPrefs.resetHomeLayout();
    await ctx.uiPrefs.update({ taskDrafts: {} });
    expect(await readFile(join(ctx.root, 'ui-preferences.json'), 'utf8')).not.toContain('第 1 份草稿');

    await ctx.database.close();
    const reopened = new DatabaseConnection(ctx.path); expect(await reopened.initialize()).toBe(11);
    const reopenedPrefs = new UiPreferencesStore(ctx.root, new WorkspaceMaintenanceGate());
    const service = new TaskDraftService(reopened, reopenedPrefs);
    const all = await service.list();
    expect(all).toHaveLength(61);
    expect(all.find(draft => draft.key === 'draft-0')).toMatchObject({ id: firstId, title: '第 1 份草稿 已修改' });
    expect(all.find(draft => draft.key === 'draft-60')).toMatchObject({ title: '第 61 份草稿  ', dueDate: '2026-12-31' });
    await reopened.close();
  } finally { await ctx.database.close().catch(() => undefined); }
});

it('rolls back both task creation and draft consumption when interrupted, then replays to the same task', async () => {
  const ctx = await setup();
  try {
    const draft = await ctx.drafts.save({ key: 'rollback', title: '提交途中中断也要保住', caseId: null, dueDate: null });
    await ctx.database.transaction((tx) => tx.run(`CREATE TRIGGER fail_draft_delete BEFORE DELETE ON task_drafts BEGIN SELECT RAISE(ABORT, 'simulated interruption'); END`));
    await expect(ctx.tasks.createTaskFromDraft({ ...taskPayload('提交途中中断也要保住'), draftKey: draft.key, draftId: draft.id })).rejects.toThrow('simulated interruption');
    expect(await ctx.drafts.get({ key: 'rollback' })).toMatchObject({ id: draft.id, title: '提交途中中断也要保住' });
    expect((await ctx.tasks.listTasks({ query: '提交途中中断', scope: 'all', sortBy: 'createdAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(0);

    await ctx.database.transaction((tx) => tx.run('DROP TRIGGER fail_draft_delete'));
    const created = await ctx.tasks.createTaskFromDraft({ ...taskPayload('提交途中中断也要保住'), draftKey: draft.key, draftId: draft.id });
    expect(await ctx.drafts.get({ key: 'rollback' })).toBeNull();
    const repeated = await ctx.tasks.createTaskFromDraft({ ...taskPayload('提交途中中断也要保住'), draftKey: draft.key, draftId: draft.id });
    expect(repeated.id).toBe(created.id);
    expect((await ctx.tasks.listTasks({ query: '提交途中中断', scope: 'all', sortBy: 'createdAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(1);
  } finally { await ctx.database.close(); }
});