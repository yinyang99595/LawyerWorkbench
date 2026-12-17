// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TaskCalendarPage } from './task-calendar-page';

const tasks = { list: vi.fn(), create: vi.fn(), setStatus: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn(), restore: vi.fn() };
const calendar = { list: vi.fn(), create: vi.fn(), remove: vi.fn() };
const cases = { list: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  cases.list.mockResolvedValue({ items: [{ id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', caseName: '合同纠纷' }] });
  tasks.list.mockResolvedValue({ items: [], total: 0 });
  calendar.list.mockResolvedValue([]);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, tasks, calendar } });
});
afterEach(cleanup);

it('creates a task through Preload and requests calendar data through Preload', async () => {
  render(<TaskCalendarPage onOpenCase={vi.fn()} />);
  await userEvent.type(await screen.findByLabelText('任务标题'), '准备答辩材料');
  await userEvent.click(screen.getByRole('button', { name: /新建任务/ }));
  expect(tasks.create).toHaveBeenCalledWith(expect.objectContaining({ title: '准备答辩材料', status: '待处理' }));
  await userEvent.click(screen.getByRole('button', { name: '日历' }));
  expect(calendar.list).toHaveBeenCalled();
});

it('updates a rendered task status only through Preload', async () => {
  tasks.list.mockResolvedValue({ items: [{ id: 'b2c7db09-1fe4-43e5-82de-852453a89631', title: '等待处理', caseId: null, caseName: null, status: '待处理', priority: '普通', dueDate: null, description: null, notes: null, archivedAt: null, completedAt: null, createdAt: '2026-09-13T00:00:00.000Z', updatedAt: '2026-09-13T00:00:00.000Z', deletedAt: null }], total: 1 });
  tasks.setStatus.mockResolvedValue({});
  render(<TaskCalendarPage onOpenCase={vi.fn()} />);
  await userEvent.selectOptions(await screen.findByLabelText('任务状态：等待处理'), '已取消');
  expect(tasks.setStatus).toHaveBeenCalledWith('b2c7db09-1fe4-43e5-82de-852453a89631', '已取消');
});

it('confirms task deletion before calling Preload and reports completion', async () => {
  const task = { id: 'b2c7db09-1fe4-43e5-82de-852453a89631', title: '等待处理', caseId: null, caseName: null, status: '待处理', priority: '普通', dueDate: null, description: null, notes: null, archivedAt: null, completedAt: null, createdAt: '2026-09-13T00:00:00.000Z', updatedAt: '2026-09-13T00:00:00.000Z', deletedAt: null };
  tasks.list.mockResolvedValue({ items: [task], total: 1 }); tasks.remove.mockResolvedValue(undefined);
  render(<TaskCalendarPage onOpenCase={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: '删除任务' }));
  expect(tasks.remove).not.toHaveBeenCalled(); expect(screen.getByText('可通过当前任务页面的已删除任务范围恢复。')).toBeTruthy();
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除任务' }));
  expect(tasks.remove).toHaveBeenCalledWith(task.id); expect(await screen.findByText('已将“等待处理”移入已删除任务范围。')).toBeTruthy();
});

it('shows local time for meetings and only the date for hearings', async () => {
  calendar.list.mockResolvedValue([
    { id: '1', source: 'calendar', title: '会议', eventType: '会议', startAt: new Date(2027, 0, 1, 0, 15).toISOString() },
    { id: '2', source: 'hearing', title: '开庭', eventType: '庭审', startAt: new Date(2027, 0, 1).toISOString() }
  ]);
  render(<TaskCalendarPage onOpenCase={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: '日历' }));
  expect(await screen.findByText('会议 · 2027-01-01 00:15')).toBeTruthy();
  expect(screen.getByText('庭审 · 2027-01-01')).toBeTruthy();
});

it('confirms calendar deletion without claiming a restore path', async () => {
  calendar.list.mockResolvedValue([{ id: 'event-1', sourceId: 'event-1', source: 'calendar', caseId: null, caseName: null, title: '庭前会议', eventType: '会议', startAt: '2026-11-18T09:00:00.000Z', endAt: null, notes: null, createdAt: '2026-11-17T00:00:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', deletedAt: null }]); calendar.remove.mockResolvedValue(undefined);
  render(<TaskCalendarPage onOpenCase={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: '日历' }));
  await userEvent.click(await screen.findByRole('button', { name: '删除日程' }));
  expect(calendar.remove).not.toHaveBeenCalled(); expect(screen.getByText('当前应用没有提供日程恢复入口，不能宣传为可从界面恢复。')).toBeTruthy();
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除日程' }));
  expect(calendar.remove).toHaveBeenCalledWith('event-1'); expect(await screen.findByText('已将“庭前会议”移入软删除状态。')).toBeTruthy();
});

it('keeps a failed task draft available for a safe retry', async () => {
  tasks.create.mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce({});
  render(<TaskCalendarPage onOpenCase={vi.fn()} />);
  const title = await screen.findByLabelText('任务标题');
  await userEvent.type(title, '准备开庭材料');
  await userEvent.click(screen.getByRole('button', { name: '新建任务' }));
  expect(await screen.findByText('任务保存失败，请填写任务标题并检查关联案件后重试。')).toBeTruthy();
  expect((title as HTMLInputElement).value).toBe('准备开庭材料');
  await userEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(tasks.create).toHaveBeenCalledTimes(2);
  expect(await screen.findByText('任务已创建。')).toBeTruthy();
});

it('never presents a failed calendar request as an empty month', async () => {
  calendar.list.mockRejectedValueOnce(new Error('unavailable'));
  render(<TaskCalendarPage onOpenCase={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: '日历' }));
  const retry = await screen.findByRole('button', { name: '重新加载' });
  expect(screen.queryByText(/本月暂无/)).toBeNull();
  await userEvent.click(retry);
  expect(await screen.findByText(/本月暂无/)).toBeTruthy();
});
