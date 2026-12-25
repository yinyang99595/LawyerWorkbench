// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CaseTaskPanel } from './case-task-panel';

const task = (overrides: Partial<{ id: string; title: string; status: '待处理' | '已完成' }> = {}) => ({
  id: overrides.id ?? 'task-1', title: overrides.title ?? '核对证据材料', caseId: 'case-a', status: overrides.status ?? '待处理',
  priority: '普通', dueDate: '2026-12-22', description: null, notes: null,
  archivedAt: null, completedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null, caseName: '供应合同纠纷'
});

const tasks = { list: vi.fn(), create: vi.fn(), setStatus: vi.fn(), remove: vi.fn(), get: vi.fn(), update: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), restore: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  tasks.list.mockResolvedValue({ items: [task()], total: 1 });
  tasks.create.mockResolvedValue(task({ id: 'task-2', title: '新任务' }));
  tasks.setStatus.mockResolvedValue(task());
  tasks.remove.mockResolvedValue(undefined);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { tasks } });
});
afterEach(cleanup);

it('lists case tasks and creates a follow-up task in place with Enter, preserving failed input', async () => {
  render(<CaseTaskPanel caseId="case-a" />);
  expect(await screen.findByText('核对证据材料')).toBeTruthy();
  const input = screen.getByLabelText('新建跟进任务');
  await userEvent.type(input, '跟进还款计划');
  fireEvent.change(screen.getByLabelText('任务截止日期'), { target: { value: '2026-12-25' } });
  tasks.create.mockRejectedValueOnce(new Error());
  await userEvent.keyboard('{Enter}');
  expect(await screen.findByText(/任务创建失败/)).toBeTruthy();
  expect((input as HTMLInputElement).value).toBe('跟进还款计划');
  await userEvent.click(screen.getByRole('button', { name: /新建任务/ }));
  await waitFor(() => expect(tasks.create).toHaveBeenCalledWith(expect.objectContaining({ title: '跟进还款计划', caseId: 'case-a', status: '待处理', dueDate: '2026-12-25' })));
  await waitFor(() => expect((input as HTMLInputElement).value).toBe(''));
});

it('ignores Enter while an IME composition is active', async () => {
  render(<CaseTaskPanel caseId="case-a" />);
  const input = await screen.findByLabelText('新建跟进任务');
  await userEvent.type(input, '拼音输入');
  const enter = screen.queryByRole('button', { name: /新建任务/ });
  expect(enter).toBeTruthy();
  input.focus();
  const event = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'nativeEvent', { value: { isComposing: true } });
  input.dispatchEvent(event);
  expect(tasks.create).not.toHaveBeenCalled();
});

it('completes and reopens tasks through Preload', async () => {
  render(<CaseTaskPanel caseId="case-a" />);
  await screen.findByText('核对证据材料');
  await userEvent.click(screen.getByRole('button', { name: '完成：核对证据材料' }));
  await waitFor(() => expect(tasks.setStatus).toHaveBeenCalledWith('task-1', '已完成'));
  tasks.list.mockResolvedValue({ items: [task({ status: '已完成' })], total: 1 });
  cleanup();
  render(<CaseTaskPanel caseId="case-a" />);
  await screen.findByText('核对证据材料');
  await userEvent.click(screen.getByRole('button', { name: '重新打开：核对证据材料' }));
  await waitFor(() => expect(tasks.setStatus).toHaveBeenCalledWith('task-1', '待处理'));
});

it('deletes a task only after dangerous-action confirmation', async () => {
  render(<CaseTaskPanel caseId="case-a" />);
  await screen.findByText('核对证据材料');
  await userEvent.click(screen.getByRole('button', { name: '删除：核对证据材料' }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
  expect(screen.getByText(/已删除任务可在/)).toBeTruthy();
  expect(tasks.remove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(tasks.remove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: '删除：核对证据材料' }));
  await userEvent.click(screen.getByRole('button', { name: '删除任务' }));
  await waitFor(() => expect(tasks.remove).toHaveBeenCalledWith('task-1'));
});

it('highlights the targeted deadline item when opened from the home timeline', async () => {
  render(<CaseTaskPanel caseId="case-a" targetId="task-1" />);
  const row = await screen.findByText('核对证据材料');
  await waitFor(() => expect(row.closest('.case-task-row')?.className).toContain('targeted'));
});