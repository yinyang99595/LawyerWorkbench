// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { CasePicker } from '../components/case-picker';
import { pickSelectOption } from '../test-utils/custom-select';

vi.mock('../dashboard/case-dashboard', () => ({ CaseDashboardView: () => null }));
vi.mock('../cases/case-detail', () => ({
  CaseDetail: ({ onBack, targetId }: { onBack(): void; targetId?: string }) =>
    <button onClick={onBack}>返回详情{targetId}</button>
}));

const record = { id: 'case', caseName: '合同纠纷', status: '审理中', updatedAt: new Date().toISOString() };
const empty = { items: [], total: 0 };
const list = vi.fn();
const calendar = vi.fn();
const docs = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue(empty);
  docs.mockResolvedValue(empty);
  calendar.mockResolvedValue([]);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: {
    system: { getStartupState: async () => ({}) }, settings: { get: async () => ({}) },
    cases: { list, get: async () => record }, clients: { list: async () => empty },
    tasks: { list: async () => empty }, calendar: { list: calendar, search: async () => [] },
    documents: { list: docs }, evidence: { searchGlobal: async () => ({ evidence: [], issues: [] }) }
  } });
});
afterEach(cleanup);

it('navigates highlighted results by keyboard, ignores IME and refreshes on return', async () => {
  docs.mockResolvedValue({ items: ['first', 'second'].map(id => ({ id, title: '合同' + id, caseId: 'case', caseName: '案件' })) });
  render(<App />);
  const input = screen.getByLabelText(/全局搜索/);
  await userEvent.type(input, '合同');
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(list).not.toHaveBeenCalled();
  await userEvent.keyboard('{Enter}');
  expect((await screen.findAllByText('合同', { selector: 'mark' })).length).toBe(2);
  await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{ArrowDown}{Enter}');
  const back = await screen.findByText('返回详情second');
  docs.mockResolvedValue(empty);
  await userEvent.click(back);
  expect(await screen.findByText('未找到结果')).toBeTruthy();
  expect(screen.getByDisplayValue('合同')).toBeTruthy();
});

it('restores the filtered page and scroll while reloading changed rows', async () => {
  let name = '原记录';
  list.mockImplementation(async ({ offset }) => ({ items: [{ ...record, caseName: offset ? name : '首页' }], total: 51 }));
  render(<App />);
  await userEvent.click(screen.getByRole('button', { name: '案件' }));
  await userEvent.type(screen.getByPlaceholderText(/搜索名称 \/ 案号 \/ 法院/), '合同{Enter}');
  await userEvent.click(await screen.findByRole('button', { name: '下一页' }));
  const row = await screen.findByText('原记录');
  document.documentElement.scrollTop = 321;
  await userEvent.click(row);
  name = '已更新';
  await userEvent.click(await screen.findByText('返回详情'));
  expect(await screen.findByText('已更新')).toBeTruthy();
  expect(document.documentElement.scrollTop).toBe(321);
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ query: '合同', offset: 50 }));
});

it('reloads the originating client after opening a linked case', async () => {
  const clients = window.lawyerWorkbench.clients;
  const client = { id: 'c', name: '客户甲', updatedAt: record.updatedAt };
  clients.list = vi.fn().mockResolvedValue({ items: [client], total: 1 });
  clients.get = vi.fn().mockResolvedValueOnce(client).mockResolvedValue({ ...client, name: '客户乙' });
  clients.getCases = vi.fn().mockResolvedValueOnce([record]).mockResolvedValue([]);
  render(<App />);
  await userEvent.click(screen.getByRole('button', { name: '客户' }));
  await userEvent.click(await screen.findByText('客户甲'));
  await userEvent.click(await screen.findByText('合同纠纷'));
  await userEvent.click(await screen.findByText('返回详情'));
  expect(await screen.findByText('客户乙')).toBeTruthy();
  expect(screen.queryByText('合同纠纷')).toBeNull();
});

it('returns to the exact calendar month and fetches fresh events', async () => {
  calendar.mockResolvedValue([{ id: 'e', source: 'calendar', caseId: 'case', title: '庭前会议', startAt: new Date().toISOString() }]);
  render(<App />);
  await userEvent.click(screen.getByRole('button', { name: '任务与日历' }));
  await userEvent.click(screen.getByRole('button', { name: '日历' }));
  await userEvent.click(screen.getByRole('button', { name: '下月' }));
  await userEvent.click(await screen.findByRole('button', { name: '打开案件' }));
  const month = calendar.mock.calls[1][0];
  calendar.mockResolvedValue([]);
  await userEvent.click(await screen.findByText('返回详情'));
  expect(await screen.findByText(/本月暂无/)).toBeTruthy();
  expect(calendar).toHaveBeenLastCalledWith(month);
});

it('pages past 100 and searches by case number without stale responses', async () => {
  const change = vi.fn();
  list.mockImplementation(async ({ offset, query }) => ({ total: query ? 1 : 101, items: [
    { ...record, id: String(offset), caseNumber: query || String(offset + 1) }
  ] }));
  render(<CasePicker label="案件选择" value="" onChange={change} />);
  const picker = screen.getByRole('combobox', { name: '案件选择' });
  await userEvent.click(await screen.findByText('下一页案件'));
  await userEvent.click(picker);
  expect(await screen.findByRole('option', { name: /合同纠纷 · 51/ })).toBeTruthy();
  await userEvent.click(screen.getByText('下一页案件'));
  await userEvent.click(picker);
  expect(await screen.findByRole('option', { name: /合同纠纷 · 101/ })).toBeTruthy();
  await pickSelectOption(picker, '合同纠纷 · 101');
  expect(change).toHaveBeenCalledWith('100');
  await userEvent.type(screen.getByPlaceholderText('案件名称或案号'), '民初88');
  await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ query: '民初88', offset: 0 })));
  await userEvent.click(picker);
  expect(await screen.findByRole('option', { name: /合同纠纷 · 民初88/ })).toBeTruthy();
});

it.each([['已归档', 'archived'], ['已删除', 'deleted'], ['当前案件', 'active']])('clears compound filters within %s', async (label, scope) => {
  list.mockResolvedValue({ items: [record], total: 1 });
  render(<App />);
  await userEvent.click(screen.getByRole('button', { name: '案件' }));
  await userEvent.click(screen.getByRole('button', { name: new RegExp('^' + label) }));
  await userEvent.type(screen.getByPlaceholderText(/搜索名称 \/ 案号 \/ 法院/), '合同{Enter}');
  await pickSelectOption(screen.getAllByRole('combobox')[0], /^审理中/);
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ query: '合同', status: '审理中', scope }));
  await userEvent.click(screen.getByText('清空筛选'));
  expect(list).toHaveBeenLastCalledWith({ query: '', scope, sortBy: 'updatedAt', sortDirection: 'desc', offset: 0, limit: 50 });
  expect(await screen.findByTitle('合同纠纷')).toBeTruthy();
});
