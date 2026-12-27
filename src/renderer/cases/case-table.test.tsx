// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultUiPreferences } from '../../shared/ui-preferences';
import type { CaseRecord } from '../../shared/cases';
import { CaseTable } from './case-table';
import { pickSelectOption } from '../test-utils/custom-select';

const base = (overrides: Partial<CaseRecord> = {}): CaseRecord => ({
  id: overrides.id ?? 'c1', caseName: overrides.caseName ?? '供应合同纠纷', caseNumber: overrides.caseNumber ?? '（2026）沪01民初1号', caseType: overrides.caseType ?? '合同',
  status: overrides.status ?? '审理中', court: overrides.court ?? '上海一中院', judge: null, filingDate: null, hearingDate: overrides.hearingDate ?? '2026-12-24',
  amount: overrides.amount ?? '1000.00', description: null, notes: null, primaryClientId: null,
  archivedAt: null, archivedFromStatus: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: overrides.updatedAt ?? '2026-12-20T00:00:00.000Z', deletedAt: null
});
const first = base();
const second = base({ id: 'c2', caseName: '劳动争议', caseNumber: '（2026）京02民终2号', status: '已判决', amount: '500.00', updatedAt: '2026-12-19T00:00:00.000Z' });

const casesApi = { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), setStatus: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn(), restore: vi.fn(), getDashboard: vi.fn(), getClients: vi.fn() };
let stored = defaultUiPreferences();
const uiPrefs = { get: vi.fn(), update: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  stored = defaultUiPreferences();
  casesApi.list.mockResolvedValue({ items: [first, second], total: 2 });
  casesApi.archive.mockResolvedValue(undefined);
  casesApi.unarchive.mockResolvedValue(undefined);
  casesApi.setStatus.mockResolvedValue(undefined);
  casesApi.remove.mockResolvedValue(undefined);
  uiPrefs.get.mockImplementation(async () => stored);
  uiPrefs.update.mockImplementation(async (patch: Parameters<typeof uiPrefs.update>[0]) => { stored = { ...stored, ...patch } as typeof stored; return stored; });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases: casesApi, uiPrefs } });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(cleanup);

it('lists cases and opens the shared detail on row click', async () => {
  const onSelect = vi.fn();
  render(<CaseTable selectedId={undefined} onSelect={onSelect} onCreate={vi.fn()} />);
  expect(await screen.findByText('供应合同纠纷')).toBeTruthy();
  expect(screen.getByText('劳动争议')).toBeTruthy();
  await userEvent.click(screen.getByText('劳动争议'));
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'c2' }));
});

it('sorts client columns locally and server columns through the request', async () => {
  render(<CaseTable selectedId={undefined} onSelect={vi.fn()} onCreate={vi.fn()} />);
  await screen.findByText('供应合同纠纷');
  await userEvent.click(screen.getByRole('button', { name: '涉案金额' }));
  const headers = screen.getAllByRole('columnheader');
  const amountHeader = headers.find(header => header.textContent?.includes('涉案金额'));
  expect(amountHeader?.getAttribute('aria-sort')).toBe('ascending');
  const rows = screen.getAllByRole('row').slice(1);
  expect(rows[0].textContent).toContain('劳动争议');
  await userEvent.click(screen.getByRole('button', { name: '开庭日期' }));
  await waitFor(() => expect(casesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ sortBy: 'hearingDate', sortDirection: 'asc' })));
});

it('applies compound filters with removable chips and metric linkage', async () => {
  render(<CaseTable selectedId={undefined} onSelect={vi.fn()} onCreate={vi.fn()} />);
  await screen.findByText('供应合同纠纷');
  await userEvent.type(screen.getByLabelText('搜索案件表格'), '合同{Enter}');
  await waitFor(() => expect(casesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ query: '合同' })));
  expect(screen.getByRole('button', { name: /移除筛选：搜索：合同/ })).toBeTruthy();
  await pickSelectOption(screen.getAllByRole('combobox')[0], '审理中');
  await waitFor(() => expect(casesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ query: '合同', status: '审理中' })));
  expect(screen.getByRole('button', { name: /移除筛选：状态：审理中/ })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /移除筛选：搜索：合同/ }));
  await waitFor(() => expect(casesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ query: '', status: '审理中' })));
  const metric = screen.getByRole('button', { name: /本页 审理中/ });
  await userEvent.click(metric);
  await waitFor(() => expect(casesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined })));
});

it('toggles density and restores stored column widths through uiPrefs', async () => {
  stored = { ...stored, table: { density: 'compact', columnWidths: { caseName: 300 } } };
  render(<CaseTable selectedId={undefined} onSelect={vi.fn()} onCreate={vi.fn()} />);
  const table = await screen.findByRole('table');
  await waitFor(() => expect(table.getAttribute('data-density')).toBe('compact'));
  const nameHeader = screen.getAllByRole('columnheader').find(header => header.textContent?.includes('案件名称'));
  await waitFor(() => expect(nameHeader?.getAttribute('style')).toContain('300px'));
  await userEvent.click(screen.getByRole('button', { name: '标准密度' }));
  await waitFor(() => expect(uiPrefs.update).toHaveBeenCalledWith({ table: { density: 'comfortable' } }));
  await waitFor(() => expect(table.getAttribute('data-density')).toBe('comfortable'));
});

it('runs bulk archive with selection, copy and delete confirmation', async () => {
  render(<CaseTable selectedId={undefined} onSelect={vi.fn()} onCreate={vi.fn()} />);
  await screen.findByText('供应合同纠纷');
  await userEvent.click(screen.getByLabelText('选择案件：供应合同纠纷'));
  await userEvent.click(screen.getByLabelText('选择案件：劳动争议'));
  expect(screen.getByRole('toolbar', { name: '批量操作' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /快捷复制/ }));
  await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('供应合同纠纷')));
  await userEvent.click(screen.getByRole('button', { name: '归档' }));
  await waitFor(() => expect(casesApi.archive).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(/已归档 2 件/)).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('toolbar', { name: '批量操作' })).toBeNull());

  await userEvent.click(screen.getByLabelText('选择案件：供应合同纠纷'));
  await userEvent.click(screen.getByRole('button', { name: /删除/ }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '删除案件' }));
  await waitFor(() => expect(casesApi.remove).toHaveBeenCalledWith('c1'));
});