// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QuickRecordLayer } from './quick-record-layer';

const recordA = { id: 'c1e0f6b2-4fd1-4a20-8f6c-000000000001', caseName: '甲案 · 买卖合同纠纷', caseNumber: '（2026）测甲初01号', deletedAt: null };
const recordB = { id: 'c1e0f6b2-4fd1-4a20-8f6c-000000000002', caseName: '乙案 · 劳动争议', caseNumber: '（2026）测乙仲02号', deletedAt: null };
const created = { id: 'task-1', title: '周五前核对回单', caseId: recordA.id, status: '待处理', priority: '普通', dueDate: null, description: null, notes: null, sourceType: null, sourceId: null, archivedAt: null, completedAt: null, createdAt: '', updatedAt: '', deletedAt: null, caseName: recordA.caseName };
const cases = { get: vi.fn(), list: vi.fn() };
const tasks = { createFromDraft: vi.fn(), create: vi.fn() };
const taskDrafts = { get: vi.fn(), save: vi.fn(), remove: vi.fn() };
let nextDraft = 1;

beforeEach(() => {
  vi.clearAllMocks();
  nextDraft = 1;
  cases.get.mockImplementation(async (id: string) => (id === recordB.id ? recordB : recordA));
  cases.list.mockResolvedValue({ items: [recordA, recordB], total: 2 });
  tasks.createFromDraft.mockResolvedValue(created);
  taskDrafts.get.mockResolvedValue(null);
  taskDrafts.save.mockImplementation(async (input: { key: string; id?: string | null; title: string; caseId?: string | null; dueDate?: string | null }) => ({
    key: input.key, id: input.id ?? `d0000000-0000-4000-8000-00000000000${nextDraft++}`, title: input.title,
    caseId: input.caseId ?? null, dueDate: input.dueDate ?? null, updatedAt: new Date().toISOString()
  }));
  taskDrafts.remove.mockResolvedValue(undefined);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, tasks, taskDrafts } });
});
afterEach(cleanup);

it('focuses the content box, shows case attribution next to save and suggests a due date without adopting it', async () => {
  render(<QuickRecordLayer initialCaseId={recordA.id} onClose={vi.fn()} onSaved={vi.fn()} />);
  const input = screen.getByLabelText('记录内容');
  await waitFor(() => expect(document.activeElement).toBe(input));
  await waitFor(() => expect(screen.getByText('归属：', { exact: false }).textContent).toContain('甲案 · 买卖合同纠纷'));
  await userEvent.type(input, '周五前核对回单');
  expect(screen.getByRole('button', { name: /设为截止日期：周五/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: '保存到甲案' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '保存到甲案' }));
  await waitFor(() => expect(tasks.createFromDraft).toHaveBeenCalledWith(expect.objectContaining({ title: '周五前核对回单', caseId: recordA.id, draftKey: 'quick' })));
});

it('allows writing first, selecting case B afterwards without losing the text, and saving to B', async () => {
  const onSaved = vi.fn();
  render(<QuickRecordLayer initialCaseId={recordA.id} onClose={vi.fn()} onSaved={onSaved} />);
  const input = screen.getByLabelText('记录内容');
  await userEvent.type(input, '明天下午收乙案收据原件');
  await userEvent.click(screen.getByRole('combobox', { name: '归属案件' }));
  await userEvent.click(await screen.findByRole('option', { name: /乙案/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: '保存到乙案' })).toBeTruthy());
  expect((input as HTMLTextAreaElement).value).toBe('明天下午收乙案收据原件');
  await userEvent.click(screen.getByRole('button', { name: '保存到乙案' }));
  await waitFor(() => expect(tasks.createFromDraft).toHaveBeenCalledWith(expect.objectContaining({
    title: '明天下午收乙案收据原件', caseId: recordB.id, sourceType: null, sourceId: null
  })));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(created, recordB.caseName));
});

it('ignores Enter during IME composition and only creates one task for repeated Enter', async () => {
  let release: () => void = () => undefined;
  tasks.createFromDraft.mockImplementation(() => new Promise((resolve) => { release = () => resolve(created); }));
  const onSaved = vi.fn();
  render(<QuickRecordLayer initialCaseId={recordA.id} onClose={vi.fn()} onSaved={onSaved} />);
  const input = screen.getByLabelText('记录内容');
  await userEvent.type(input, '周五前核对回单');
  // 中文输入法选词：keyCode 229 时 Enter 只确认候选词。
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  expect(tasks.createFromDraft).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(tasks.createFromDraft).toHaveBeenCalledTimes(1));
  // 创建尚未返回时再按一次回车，也不能再建一条。
  fireEvent.keyDown(input, { key: 'Enter' });
  await Promise.resolve();
  expect(tasks.createFromDraft).toHaveBeenCalledTimes(1);
  release();
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(created, recordA.caseName));
});

it('keeps failed input and retries with the same stable draft id', async () => {
  tasks.createFromDraft.mockRejectedValueOnce(new Error('写入失败'));
  const onSaved = vi.fn();
  render(<QuickRecordLayer initialCaseId={recordA.id} onClose={vi.fn()} onSaved={onSaved} />);
  await userEvent.type(screen.getByLabelText('记录内容'), '明天下午客户送收据');
  await userEvent.click(screen.getByRole('button', { name: '保存到甲案' }));
  expect(await screen.findByText('任务保存失败，已保留输入内容，请重试。')).toBeTruthy();
  expect((screen.getByLabelText('记录内容') as HTMLTextAreaElement).value).toBe('明天下午客户送收据');
  await userEvent.click(screen.getByRole('button', { name: '保存到甲案' }));
  await waitFor(() => expect(tasks.createFromDraft).toHaveBeenCalledTimes(2));
  const first = tasks.createFromDraft.mock.calls[0][0];
  const second = tasks.createFromDraft.mock.calls[1][0];
  expect(second.draftId).toBe(first.draftId);
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
});

it('restores a migrated stored draft with its original case attribution', async () => {
  taskDrafts.get.mockResolvedValue({
    key: 'quick', id: 'd0000000-0000-4000-8000-000000000099', title: '旧版留下的半句', caseId: recordB.id, dueDate: null, updatedAt: new Date().toISOString()
  });
  render(<QuickRecordLayer initialCaseId={recordA.id} onClose={vi.fn()} onSaved={vi.fn()} />);
  const input = screen.getByLabelText('记录内容') as HTMLTextAreaElement;
  await waitFor(() => expect(input.value).toBe('旧版留下的半句'));
  await waitFor(() => expect(screen.getByRole('button', { name: '保存到乙案' })).toBeTruthy());
});