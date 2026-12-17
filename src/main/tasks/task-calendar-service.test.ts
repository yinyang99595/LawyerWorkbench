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
    const path = join(root, 'data', 'workbench.db'); const database = new DatabaseConnection(path); expect(await database.initialize()).toBe(8);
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
    await database.close(); const reopened = new DatabaseConnection(path); expect(await reopened.initialize()).toBe(8); const persisted = new TaskCalendarService(reopened); expect((await persisted.getTask({ id: task.id }))?.title).toBe('准备开庭材料'); expect((await persisted.listCalendar({ from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' })).some((item) => item.sourceId === event.id)).toBe(true); await reopened.close();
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
});
