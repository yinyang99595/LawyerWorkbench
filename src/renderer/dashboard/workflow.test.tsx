// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { pickSelectOption } from '../test-utils/custom-select';

const record = { id: 'a', caseName: '庭审案件', hearingDate: '2026-12-14', updatedAt: new Date().toISOString(), createdAt: new Date().toISOString() };
const second = { ...record, id: 'b', caseName: '其他案件' };
const setStatus = vi.fn();
const create = vi.fn();
const createClient = vi.fn();
const empty = { items: [], total: 0 };
beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: {
    system: { getStartupState: async () => ({}) }, settings: { get: async () => ({}) },
    cases: { getDashboard: async () => ({
      today: '2026-12-13', upcomingHearings: [record], deadlines: [
        { id: 'today', title: '核对材料', dueDate: '2026-12-13' },
        { id: 'late', title: '昨日任务', dueDate: '2026-12-12' },
        { id: 'soon', title: '明日任务', dueDate: '2026-12-14' }
      ], appointments: []
    }), get: async (id: string) => id === 'a' ? record : second, getClients: async () => [],
    list: async () => ({ items: [record, second], total: 2 }) },
    clients: { getDashboard: async () => ({ recentUpdatedClients: [] }), list: async () => empty, create: createClient },
    dashboard: { get: async () => ({ recentEvidence: [], recentIssues: [] }) },
    tasks: { setStatus, create, createFromDraft: create, list: async () => empty }, calendar: { create }, evidence: { create },
    taskDrafts: {
      get: async () => null,
      save: async (input: { key: string; id?: string | null; title: string; caseId?: string | null; dueDate?: string | null }) => ({ key: input.key, id: input.id ?? 'draft-1', title: input.title, caseId: input.caseId ?? null, dueDate: input.dueDate ?? null, updatedAt: new Date().toISOString() }),
      remove: async () => undefined
    }
  } });
});
afterEach(cleanup);

it('keeps a failed task, then completes it and opens a hearing with session history', async () => {
  setStatus.mockRejectedValueOnce(new Error());
  render(<App />);
  const check = await screen.findByLabelText('完成核对材料');
  await userEvent.click(check);
  expect(await screen.findByText(/任务完成失败/)).toBeTruthy();
  await userEvent.click(check);
  expect(setStatus).toHaveBeenCalledWith('today', '已完成');
  expect(await screen.findByText(/今天暂无/)).toBeTruthy();
  expect(screen.getByText('昨日任务')).toBeTruthy();
  await userEvent.click(screen.getByText('庭审案件'));
  await userEvent.click(await screen.findByText('返回上一页'));
  await waitFor(() => expect(screen.getAllByText('庭审案件')).toHaveLength(2));
});

it('opens quick record from a case without leaving the page, lets the user pick another case and shows where it was filed', async () => {
  create.mockResolvedValueOnce({ id: 't-new', title: '明天下午客户送收据', caseId: 'b', status: '待处理', priority: '普通', dueDate: null });
  render(<App />);
  await userEvent.click(await screen.findByText('庭审案件'));
  await screen.findByText('返回上一页');
  await userEvent.click(screen.getByText(/快速新建/));
  await userEvent.click(screen.getByText('新建任务'));
  const dialog = await screen.findByRole('dialog', { name: '快捷记录任务' });
  expect(dialog).toBeTruthy();
  const input = screen.getByLabelText('记录内容');
  await waitFor(() => expect(document.activeElement).toBe(input));
  await userEvent.type(input, '明天下午客户送收据');
  const picker = screen.getByLabelText('归属案件');
  await waitFor(() => expect(picker.getAttribute('data-value')).toBe('a'));
  await waitFor(() => expect(screen.getByText('归属：', { exact: false }).textContent).toContain('庭审案件'));
  await pickSelectOption(picker, '其他案件');
  await waitFor(() => expect(screen.getByText('归属：', { exact: false }).textContent).toContain('其他案件'));
  await userEvent.click(input);
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: '明天下午客户送收据', caseId: 'b', dueDate: null })));
  expect(await screen.findByText('已记入其他案件')).toBeTruthy();
  expect(screen.getByRole('button', { name: '查看任务' })).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '快捷记录任务' })).toBeNull());
  // 记录后仍停留在原案件页，不跳走。
  expect(screen.getByText('返回上一页')).toBeTruthy();
});

it.each(['日程', '证据'])('prefills an editable case for %s, preserves failed input and continues', async kind => {
  render(<App />);
  await userEvent.click(await screen.findByText('庭审案件'));
  await screen.findByText('返回上一页');
  await userEvent.click(screen.getByText(/快速新建/));
  await userEvent.click(screen.getByText('新建' + kind));
  const title = await screen.findByLabelText(kind + '名称');
  expect(document.activeElement).toBe(title);
  const picker = screen.getByLabelText('关联案件');
  await waitFor(() => expect(picker.getAttribute('data-value')).toBe('a'));
  await pickSelectOption(picker, '其他案件');
  await userEvent.type(title, '第一条');
  const dateLabels: Record<string, string> = { 任务: '截止日期', 日程: '开始时间', 证据: '取得日期' };
  const dateLabel = dateLabels[kind];
  await userEvent.click(screen.getByLabelText(dateLabel));
  await userEvent.click(await screen.findByRole('button', { name: '明天' }));
  create.mockRejectedValueOnce(new Error());
  await userEvent.click(screen.getByText('保存并继续新增'));
  expect(await screen.findByText(/保存失败/)).toBeTruthy();
  expect(screen.getByDisplayValue('第一条')).toBeTruthy();
  await userEvent.click(screen.getByText('保存并继续新增'));
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: '第一条', caseId: 'b' }));
  expect((title as HTMLInputElement).value).toBe('');
  expect(picker.getAttribute('data-value')).toBe('b');
  await userEvent.type(title, '第二条');
  await userEvent.keyboard('{Control>}{Enter}{/Control}');
  expect(create).toHaveBeenCalledTimes(3);
  await screen.findByText('返回上一页');
});

it('blocks missing document fields and cancels a dirty form only after confirmation', async () => {
  render(<App />);
  await userEvent.click(await screen.findByText('＋ 文书'));
  await userEvent.click(screen.getByText('保存文书'));
  expect(screen.getByText('请选择所属案件。')).toBeTruthy();
  expect(screen.getByText('请选择文书文件。')).toBeTruthy();
  await userEvent.type(screen.getByRole('textbox', { name: /文书名称/ }), '委托书');
  await userEvent.keyboard('{Escape}');
  await userEvent.click(await screen.findByText('放弃修改'));
  expect(await screen.findByText('今日时间线')).toBeTruthy();
});

it('scopes shortcuts to the list, form and dialog and respects composition and textareas', async () => {
  render(<App />);
  await userEvent.click(screen.getByRole('button', { name: '客户' }));
  await userEvent.keyboard('{Control>}f{/Control}');
  const search = screen.getByPlaceholderText(/搜索客户名称/);
  expect(document.activeElement).toBe(search);
  fireEvent.keyDown(search, { key: 'n', ctrlKey: true, isComposing: true });
  fireEvent.compositionStart(search);
  fireEvent.keyDown(search, { key: 'n', ctrlKey: true });
  fireEvent.compositionEnd(search);
  expect(screen.queryByText('保存客户')).toBeNull();
  await userEvent.keyboard('{Control>}n{/Control}');
  const title = await screen.findByLabelText(/客户名称/);
  await userEvent.type(title, '客户甲');
  fireEvent.keyDown(title, { key: 's', ctrlKey: true, isComposing: true });
  fireEvent.keyDown(document.querySelector('textarea')!, { key: 'Enter', ctrlKey: true });
  expect(createClient).not.toHaveBeenCalled();
  await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
  expect(await screen.findByRole('dialog')).toBeTruthy();
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await userEvent.click(screen.getByText('保存并继续新增'));
  expect((title as HTMLInputElement).value).toBe('');
  await userEvent.type(title, '客户乙');
  createClient.mockRejectedValueOnce(new Error());
  await userEvent.keyboard('{Control>}s{/Control}');
  expect(await screen.findByText(/客户保存失败/)).toBeTruthy();
  expect(screen.getByDisplayValue('客户乙')).toBeTruthy();
});
