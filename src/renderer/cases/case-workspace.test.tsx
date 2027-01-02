// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultUiPreferences, type UiPreferences } from '../../shared/ui-preferences';
import type { CaseRecord } from '../../shared/cases';
import { CaseWorkspace } from './case-workspace';

const record: CaseRecord = {
  id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', caseName: '测试案件', caseNumber: '（2026）测01号', caseType: '合同', status: '审理中', court: '测试法院', judge: null,
  filingDate: null, hearingDate: null, amount: null, description: null, notes: null,
  primaryClientId: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z', deletedAt: null
};
const second: CaseRecord = { ...record, id: 'e5779f80-8870-4471-a658-b3f7bbcf1fe3', caseName: '第二案件' };

const casesApi = { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), setStatus: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn(), restore: vi.fn(), getDashboard: vi.fn(), getClients: vi.fn() };
let stored: UiPreferences;
const uiPrefs = { get: vi.fn(), update: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  stored = defaultUiPreferences();
  casesApi.list.mockResolvedValue({ items: [record, second], total: 2 });
  casesApi.get.mockImplementation(async (id: string) => (id === record.id ? record : id === second.id ? second : null));
  casesApi.getClients.mockResolvedValue([]);
  uiPrefs.get.mockImplementation(async () => stored);
  uiPrefs.update.mockImplementation(async (patch: Partial<UiPreferences>) => { stored = { ...stored, ...patch }; return stored; });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases: casesApi, uiPrefs } });
});
afterEach(cleanup);

const base = { detailTab: 'overview' as const, onSelect: vi.fn(), onCreate: vi.fn(), onBack: vi.fn(), onEdit: vi.fn(), onChanged: vi.fn(), onCloseTab: vi.fn() };

it('registers the selected case as a tab, pins it and persists through uiPrefs', async () => {
  render(<CaseWorkspace {...base} selected={record} />);
  await screen.findByText('测试案件', { selector: '.case-tab-label' });
  await waitFor(() => expect(uiPrefs.update).toHaveBeenCalledWith(expect.objectContaining({ caseTabs: expect.objectContaining({ open: [record.id] }) })));
  await userEvent.click(screen.getByRole('button', { name: '固定标签：测试案件' }));
  await waitFor(() => expect(uiPrefs.update.mock.calls.at(-1)?.[0]?.caseTabs?.pinned).toEqual([record.id]));
  await userEvent.click(screen.getByRole('button', { name: '取消固定：测试案件' }));
  await waitFor(() => expect(uiPrefs.update.mock.calls.at(-1)?.[0]?.caseTabs?.pinned).toEqual([]));
});

it('closes a tab into recently closed and reopens it from the menu', async () => {
  const onCloseTab = vi.fn();
  stored = { ...stored, caseTabs: { pinned: [], open: [record.id], recentlyClosed: [] } };
  render(<CaseWorkspace {...base} onCloseTab={onCloseTab} selected={record} />);
  await screen.findByText('测试案件', { selector: '.case-tab-label' });
  await userEvent.click(screen.getByRole('button', { name: '关闭标签：测试案件' }));
  expect(onCloseTab).toHaveBeenCalledWith(record.id, []);
  await waitFor(() => expect(uiPrefs.update.mock.calls.at(-1)?.[0]?.caseTabs?.recentlyClosed).toEqual([record.id]));
  await userEvent.click(screen.getByRole('button', { name: /最近关闭/ }));
  await userEvent.click(await screen.findByRole('menuitem', { name: '测试案件' }));
  await waitFor(() => expect(uiPrefs.update.mock.calls.at(-1)?.[0]?.caseTabs?.open).toEqual([record.id]));
  await waitFor(() => expect(base.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: record.id })));
});

it('keeps the tab and offers a retry when closing cannot read the next case', async () => {
  const onCloseTab = vi.fn().mockRejectedValueOnce(new Error('读取失败'));
  stored = { ...stored, caseTabs: { pinned: [], open: [record.id], recentlyClosed: [] } };
  render(<CaseWorkspace {...base} onCloseTab={onCloseTab} selected={record} />);
  await screen.findByText('测试案件', { selector: '.case-tab-label' });
  await userEvent.click(screen.getByRole('button', { name: '关闭标签：测试案件' }));
  expect(await screen.findByText(/已保留当前标签/)).toBeTruthy();
  expect(stored.caseTabs?.recentlyClosed).toEqual([]);
});

it('keeps the recently-closed entry when the case cannot be read and allows retry', async () => {
  stored = { ...stored, caseTabs: { pinned: [], open: [second.id], recentlyClosed: [record.id] } };
  render(<CaseWorkspace {...base} selected={second} onCloseTab={vi.fn()} />);
  await screen.findByText('第二案件', { selector: '.case-tab-label' });
  await userEvent.click(screen.getByRole('button', { name: /最近关闭/ }));
  const failedItem = await screen.findByRole('menuitem', { name: '测试案件' });
  casesApi.get.mockRejectedValueOnce(new Error('读取失败'));
  await userEvent.click(failedItem);
  expect(await screen.findByText(/暂时无法读取该案件/)).toBeTruthy();
  expect(stored.caseTabs?.recentlyClosed).toContain(record.id);
  // 读取失败后「最近关闭」菜单仍保留该入口，可直接重试。
  await userEvent.click(await screen.findByRole('menuitem', { name: '测试案件' }));
  await waitFor(() => expect(base.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: record.id })));
});

it('switches cases with arrow keys inside the rail list', async () => {
  const onSelect = vi.fn();
  render(<CaseWorkspace {...base} onSelect={onSelect} selected={record} />);
  await screen.findByRole('option', { name: /测试案件/ });
  const list = screen.getByRole('listbox', { name: '案件切换列表' });
  list.focus();
  await userEvent.keyboard('{ArrowDown}');
  await waitFor(() => expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: second.id })));
  await userEvent.keyboard('{ArrowUp}');
  await waitFor(() => expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: record.id })));
});

it('persists rail width changes from the resizer via keyboard', async () => {
  render(<CaseWorkspace {...base} selected={record} />);
  const resizer = await screen.findByRole('separator', { name: '调整案件列表宽度' });
  resizer.focus();
  await userEvent.keyboard('{ArrowRight}');
  // 默认 rail 宽度已由 320 收紧为 264,键盘右移一次后为 280。
  await waitFor(() => expect(uiPrefs.update).toHaveBeenCalledWith({ workspace: { railWidth: 280 } }));
});

it('最近关闭菜单：局部 Esc 关闭返还焦点且不重开，方向键/Home/End 与 roving tabindex 生效，外部点击和失焦关闭', async () => {
  stored = { ...stored, caseTabs: { pinned: [], open: [record.id], recentlyClosed: [second.id, record.id] } };
  render(<CaseWorkspace {...base} selected={record} />);
  await screen.findByText('测试案件', { selector: '.case-tab-label' });
  const trigger = screen.getByRole('button', { name: /最近关闭/ });
  fireEvent.click(trigger);
  const menu = await screen.findByRole('menu');
  expect(menu).toBeTruthy();
  const items = await screen.findAllByRole('menuitem');
  expect(items.map((item) => item.textContent)).toEqual(['第二案件', '测试案件']);
  expect(items[0].tabIndex).toBe(0);
  expect(items[1].tabIndex).toBe(-1);

  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(items[0], { key: 'End' });
  expect(document.activeElement).toBe(items[1]);
  expect(items[1].tabIndex).toBe(0);
  expect(items[0].tabIndex).toBe(-1);
  fireEvent.keyDown(items[1], { key: 'Home' });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(items[0], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[1]);

  fireEvent.keyDown(items[1], { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  // 若被全局 Esc 二次点击，aria-expanded 会再次变为 true。
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(trigger);
  await screen.findByRole('menu');
  fireEvent.pointerDown(document.body);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

  fireEvent.click(trigger);
  const item = await screen.findByRole('menuitem', { name: '测试案件' });
  const outside = screen.getByRole('button', { name: '表格视图' });
  outside.focus();
  fireEvent.blur(item, { relatedTarget: outside });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  expect(document.activeElement).toBe(outside);
  expect(document.activeElement).not.toBe(document.body);
});