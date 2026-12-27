import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaseService } from '../cases/case-service';
import { DatabaseConnection } from '../database/database-connection';
import { TaskCalendarService } from './task-calendar-service';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

const caseInput = { caseName: '任务案件', caseNumber: null, caseType: '民事', status: '审理中' as const, court: null, judge: null, filingDate: null, hearingDate: '2026-10-10', amount: null, description: null, notes: null, primaryClientId: null };

describe('TaskCalendarService', () => {
  it('persists tasks and calendar events, and aggregates task deadlines and hearings', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-tasks-')); roots.push(root);
    const path = join(root, 'data', 'workbench.db'); const database = new DatabaseConnection(path); expect(await database.initialize()).toBe(11);
    const caseRecord = await new CaseService(database).create(caseInput); const service = new TaskCalendarService(database);
    const task = await service.createTask({ title: '准备开庭材料', caseId: caseRecord.id, status: '待处理', priority: '高', dueDate: '2026-10-08', description: null, notes: null });
    await service.setTaskStatus({ id: task.id, status: '进行中' });
    const event = await service.createEvent({ caseId: caseRecord.id, title: '与客户沟通', eventType: '会议', startAt: '2026-10-07T09:00:00.000Z', endAt: '2026-10-07T10:00:00.000Z', notes: null });
    expect((await service.searchEvents('客户'))[0]).toMatchObject({ id: event.id, caseName: caseInput.caseName });
    expect(await service.searchEvents('%')).toEqual([]);
    const calendar = await service.listCalendar({ from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' });
    expect(calendar.map((item) => item.source)).toEqual(expect.arrayContaining(['calendar', 'task', 'hearing']));
    await service.archiveTask({ id: task.id }); expect((await service.listTasks({ query: '', scope: 'archived', sortBy: 'dueDate', sortDirection: 'asc', limit: 20, offset: 0 })).items).toHaveLength(1);
    await service.unarchiveTask({ id: task.id }); await service.removeTask({ id: task.id }); expect((await service.listTasks({ query: '', scope: 'deleted', sortBy: 'dueDate', sortDirection: 'asc', limit: 20, offset: 0 })).items).toHaveLength(1); await service.restoreTask({ id: task.id });
    await database.close(); const reopened = new DatabaseConnection(path); expect(await reopened.initialize()).toBe(11); const persisted = new TaskCalendarService(reopened); expect((await persisted.getTask({ id: task.id }))?.title).toBe('准备开庭材料'); expect((await persisted.listCalendar({ from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' })).some((item) => item.sourceId === event.id)).toBe(true); await reopened.close();
  });

  it('assigns midnight to one local month and keeps date-only entries on their own day', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-month-'));
    roots.push(root);
    const db = new DatabaseConnection(join(root, 'data', 'workbench.db'));
    await db.initialize();
    try {
      const service = new TaskCalendarService(db);
      const midnight = new Date(2027, 0, 1).toISOString();
      await new CaseService(db).create({ ...caseInput, hearingDate: '2027-01-01' });
      await service.createTask({ title: '年底截止', caseId: null, status: '待处理', priority: '高', dueDate: '2026-12-31', description: null, notes: null });
      const event = { title: '跨年', eventType: '会议' as const, startAt: midnight, endAt: null, caseId: null, notes: null };
      await service.createEvent(event);
      await service.createEvent({ ...event, startAt: new Date(Date.parse(midnight) - 1).toISOString() });
      const december = await service.listCalendar({ from: new Date(2026, 11, 1).toISOString(), to: midnight });
      const january = await service.listCalendar({ from: midnight, to: new Date(2027, 1, 1).toISOString() });
      expect(december.map(item => item.source)).toEqual(['task', 'calendar']);
      expect(january.map(item => item.source)).toEqual(['calendar', 'hearing']);
      expect(january[1].startAt).toBe(midnight);
      await expect(service.createEvent({ ...event, startAt: '2027-01-01T08:00:00+08:00', endAt: '2027-01-01T01:00:00Z' })).resolves.toBeDefined();
      await expect(service.listCalendar({ from: '2027-01-01T01:00:00Z', to: '2027-01-01T08:00:00+08:00' })).rejects.toThrow('结束时间');
    } finally {
      await db.close();
    }
  });

  it('rejects tasks and events for missing cases', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-tasks-')); roots.push(root); const database = new DatabaseConnection(join(root, 'data', 'workbench.db')); await database.initialize(); const service = new TaskCalendarService(database); const missing = 'd5779f80-8870-4471-a658-b3f7bbcf1fe2';
    await expect(service.createTask({ title: '无效关联', caseId: missing, status: '待处理', priority: '普通', dueDate: null, description: null, notes: null })).rejects.toThrow('案件');
    await expect(service.createEvent({ caseId: missing, title: '无效日程', eventType: '日程', startAt: '2026-10-07T09:00:00.000Z', endAt: null, notes: null })).rejects.toThrow('案件'); await database.close();
  });

  it('validates material type, id, active state and case ownership in the write transaction', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-task-source-')); roots.push(root);
    const db = new DatabaseConnection(join(root, 'data', 'workbench.db')); await db.initialize();
    try {
      const cases = new CaseService(db);
      const caseA = await cases.create({ ...caseInput, caseName: '甲案 · 同名材料' });
      const caseB = await cases.create({ ...caseInput, caseName: '乙案 · 同名材料' });
      const service = new TaskCalendarService(db);
      const now = '2026-12-27T04:00:00.000Z';
      const docA = 'a1000000-0000-4000-8000-000000000101';
      const docB = 'b1000000-0000-4000-8000-000000000102';
      const evA = 'a2000000-0000-4000-8000-000000000103';
      const evB = 'b2000000-0000-4000-8000-000000000104';
      await db.transaction((tx) => {
        for (const [id, caseId, key] of [[docA, caseA.id, 'objects/aa/a1'], [docB, caseB.id, 'objects/bb/b1']] as const) {
          tx.run('INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)',
            [id, caseId, '转账回单', '书证', '2026-10-24', '草稿', null, null, key, '转账回单.txt', 'text/plain', 12, 'abc', null, now, now]);
        }
        for (const [id, caseId] of [[evA, caseA.id], [evB, caseB.id]] as const) {
          tx.run('INSERT INTO evidence (id, case_id, title, evidence_type, source, description, obtained_date, status, authenticity_status, relevance_status, admissibility_status, notes, archived_at, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)',
            [id, caseId, '转账回单（证据）', '书证', '银行', null, '2026-10-24', '待整理', '未审查', '未评价', '未评价', null, null, now, now]);
        }
      });
      const base = { title: '跟进回单', status: '待处理' as const, priority: '普通' as const, dueDate: null, description: null, notes: null };

      // 正确组合（甲乙两案同名文书/证据各用各的 ID）正常保存。
      const savedDocB = await service.createTask({ ...base, caseId: caseB.id, sourceType: 'document', sourceId: docB });
      const savedEvA = await service.createTask({ ...base, caseId: caseA.id, sourceType: 'evidence', sourceId: evA });
      expect(savedDocB).toMatchObject({ caseId: caseB.id, sourceType: 'document', sourceId: docB });
      expect(savedEvA).toMatchObject({ caseId: caseA.id, sourceType: 'evidence', sourceId: evA });

      // 错案组合被主进程事务拒绝，不留下脏任务；普通来电可独立记到乙案。
      await expect(service.createTask({ ...base, caseId: caseA.id, sourceType: 'document', sourceId: docB })).rejects.toThrow('不属于所选案件');
      await expect(service.createTask({ ...base, caseId: caseB.id, sourceType: 'evidence', sourceId: evA })).rejects.toThrow('不属于所选案件');
      await expect(service.createTask({ ...base, caseId: null, sourceType: 'document', sourceId: docB })).rejects.toThrow('必须归属案件');
      await expect(service.createTask({ ...base, caseId: caseB.id, sourceType: 'document', sourceId: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2' })).rejects.toThrow('不存在或已删除');
      await expect(service.createTask({ ...base, caseId: caseB.id, sourceType: 'document', sourceId: null })).rejects.toThrow('必须同时提供');
      const ordinary = await service.createTask({ ...base, title: '普通来电：明天下午取材料', caseId: caseB.id });
      expect(ordinary).toMatchObject({ caseId: caseB.id, sourceType: null, sourceId: null });

      // 归档或删除的材料无效；其他案件同名 ID 不能借壳。
      await db.transaction((tx) => tx.run('UPDATE evidence SET archived_at=? WHERE id=?', [now, evB]));
      await expect(service.createTask({ ...base, caseId: caseB.id, sourceType: 'evidence', sourceId: evB })).rejects.toThrow('已归档');

      // 已建立任务在来源材料后来被删除后仍可查看、改状态和编辑（来源不变时不重复要求材料有效）。
      await db.transaction((tx) => tx.run('UPDATE documents SET deleted_at=? WHERE id=?', [now, docB]));
      expect((await service.getTask({ id: savedDocB.id }))?.sourceId).toBe(docB);
      await expect(service.setTaskStatus({ id: savedDocB.id, status: '进行中' })).resolves.toMatchObject({ status: '进行中' });
      await expect(service.updateTask({ ...savedDocB, title: '跟进回单（已核对）' })).resolves.toMatchObject({ title: '跟进回单（已核对）', sourceId: docB });
      const all = await service.listTasks({ query: '', scope: 'all', sortBy: 'dueDate', sortDirection: 'asc', limit: 50, offset: 0 });
      expect(all.items.filter((task) => task.title.startsWith('跟进回单'))).toHaveLength(2);
    } finally {
      await db.close();
    }
  });
});
