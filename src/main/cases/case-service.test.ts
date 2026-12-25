import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseConnection } from '../database/database-connection';
import { TaskCalendarService } from '../tasks/task-calendar-service';
import { CaseService } from './case-service';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const baseCase = {
  caseName: '供应合同纠纷',
  caseNumber: '（2026）沪01民初100号',
  caseType: '合同',
  status: '审理中' as const,
  court: '上海市第一中级人民法院',
  judge: '王法官',
  filingDate: '2026-03-01',
  hearingDate: '2026-04-01',
  amount: '125000.50',
  description: '基础事实摘要',
  notes: '内部办案备注'
  , primaryClientId: null
};

describe('CaseService', () => {
  it('counts all local hearings and only unfinished deadlines through day seven after restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-overview-'));
    temporaryDirectories.push(root);
    const db = new DatabaseConnection(join(root, 'data', 'workbench.db'));
    await db.initialize();
    const cases = new CaseService(db);
    const tasks = new TaskCalendarService(db);
    const day = (offset: number) => {
      const now = new Date();
      return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset)).toISOString().slice(0, 10);
    };
    try {
      for (const offset of [-1, 0, 1, 2, 3, 4, 29, 30]) {
        await cases.create({ ...baseCase, caseNumber: null, hearingDate: day(offset) });
      }
      for (const offset of [-1, 0, 7, 8]) {
        await tasks.createTask({ title: String(offset), dueDate: day(offset), priority: '高', status: '待处理', caseId: null, description: null, notes: null });
      }
      await tasks.createEvent({ caseId: null, title: '零点', startAt: new Date(day(0) + 'T00:00:00').toISOString(), eventType: '日程', endAt: null, notes: null });
      const linkedCase = await cases.create({ ...baseCase, caseNumber: null, caseName: '期限关联案件', hearingDate: day(0) });
      await tasks.createTask({ title: 'linked', dueDate: day(0), priority: '普通', status: '待处理', caseId: linkedCase.id, description: null, notes: null });
      await tasks.createEvent({ caseId: linkedCase.id, title: '关联日程', startAt: new Date(day(0) + 'T09:00:00').toISOString(), eventType: '日程', endAt: null, notes: null });
      const data = await cases.getDashboard();
      expect(data.today).toBe(day(0));
      expect(data.upcomingHearings.map(item => item.hearingDate)).toEqual([0, 0, 1, 2, 3, 4, 29].map(day));
      expect(data.appointments.map(item => item.title)).toEqual(['零点', '关联日程']);
      expect(data.appointments.find(item => item.title === '关联日程')?.caseId).toBe(linkedCase.id);
      expect(data.appointments.find(item => item.title === '零点')?.caseId).toBeNull();
      expect(data.deadlines.map(item => item.title).sort()).toEqual(['-1', '0', '7', 'linked']);
      const linkedDeadline = data.deadlines.find(item => item.title === 'linked');
      expect(linkedDeadline?.caseId).toBe(linkedCase.id);
      expect(linkedDeadline?.caseName).toBe('期限关联案件');
      expect(data.deadlines.filter(item => item.title === '0').every(item => item.caseId === null)).toBe(true);
      expect(linkedDeadline).toBeDefined();
      await tasks.setTaskStatus({ id: linkedDeadline!.id, status: '已完成' });
      await db.close();
      await db.initialize();
      expect((await cases.getDashboard()).deadlines.map(item => item.title).sort()).toEqual(['-1', '0', '7']);
    } finally { await db.close(); }
  });

  it('creates, updates, searches, filters and persists cases across database restarts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-cases-'));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, 'data', 'workbench.db');
    const database = new DatabaseConnection(databasePath);
    await database.initialize();
    const cases = new CaseService(database);

    const created = await cases.create(baseCase);
    expect(created.caseName).toBe(baseCase.caseName);
    expect((await cases.list({ query: '上海', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(1);
    expect((await cases.list({ query: '', caseType: '刑事', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(0);

    const updated = await cases.update({ ...baseCase, id: created.id, caseName: '供应合同纠纷（二审）', status: '已判决' });
    expect(updated.caseName).toBe('供应合同纠纷（二审）');
    expect(updated.status).toBe('已判决');
    await database.close();

    const reopenedDatabase = new DatabaseConnection(databasePath);
    await reopenedDatabase.initialize();
    const reopenedCases = new CaseService(reopenedDatabase);
    expect((await reopenedCases.get(created.id))?.caseName).toBe('供应合同纠纷（二审）');
    await reopenedDatabase.close();
  });

  it('archives independently from deletion and restores soft-deleted cases', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-cases-'));
    temporaryDirectories.push(directory);
    const database = new DatabaseConnection(join(directory, 'data', 'workbench.db'));
    await database.initialize();
    const cases = new CaseService(database);
    const created = await cases.create(baseCase);

    const archived = await cases.archive(created);
    expect(archived.status).toBe('已归档');
    expect((await cases.list({ query: '', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(0);
    expect((await cases.list({ query: '', scope: 'archived', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(1);
    expect((await cases.unarchive(created)).status).toBe('审理中');

    await cases.remove(created);
    expect((await cases.list({ query: '', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(0);
    expect((await cases.list({ query: '', scope: 'deleted', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(1);
    expect((await cases.restore(created)).deletedAt).toBeNull();
    await database.close();
  });

  it('validates required fields, dates, amount and field length', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-cases-'));
    temporaryDirectories.push(directory);
    const database = new DatabaseConnection(join(directory, 'data', 'workbench.db'));
    await database.initialize();
    const cases = new CaseService(database);

    await expect(cases.create({ ...baseCase, caseName: '  ' })).rejects.toThrow('案件名称');
    await expect(cases.create({ ...baseCase, filingDate: '2026-02-30' })).rejects.toThrow('日期格式');
    await expect(cases.create({ ...baseCase, amount: '-1' })).rejects.toThrow('涉案金额');
    await expect(cases.create({ ...baseCase, notes: 'x'.repeat(10001) })).rejects.toThrow('备注');
    await database.close();
  });
});
