// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./cases/case-detail', () => ({ CaseDetail: ({ initialTab }: { initialTab?: string }) => <div data-testid="case-detail">{initialTab}</div> }));
vi.mock('./cases/case-form', async () => {
  const { useState } = await import('react');
  const { useDirtyRegistration, useDirtySnapshot } = await import('./components/unsaved-changes-guard');
  return { CaseForm: ({ onCancel }: { onCancel(): void }) => {
    const [value, setValue] = useState('');
    const { dirty, restoreBaseline } = useDirtySnapshot({ value });
    useDirtyRegistration({ id: 'app-case-draft', dirty, saving: false, onDiscard: () => setValue(restoreBaseline().value) });
    return <><input aria-label="案件草稿" value={value} onChange={(event) => setValue(event.target.value)} /><button type="button" onClick={onCancel}>取消案件</button></>;
  } };
});
vi.mock('./cases/case-workspace', async () => {
  const { CaseDetail } = await import('./cases/case-detail');
  return {
    CaseWorkspace: ({ selected, detailTab, targetId, onCreate }: { selected?: { id: string }; detailTab?: import('./cases/case-detail').CaseDetailTab; targetId?: string; onCreate(): void }) =>
      selected
        ? <CaseDetail id={selected.id} initialTab={detailTab} targetId={targetId} onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />
        : <button data-testid="workspace-empty" onClick={onCreate}>选择案件</button>
  };
});
vi.mock('./clients/client-detail', () => ({ ClientDetail: () => <div /> }));
vi.mock('./clients/client-form', () => ({ ClientForm: () => <div /> }));
vi.mock('./clients/client-list', () => ({ ClientList: () => <div data-testid="client-list" /> }));
vi.mock('./dashboard/case-dashboard', () => ({ CaseDashboardView: ({ onCreate }: { onCreate(): void }) => <button data-testid="dashboard" onClick={onCreate}>新建案件</button> }));
vi.mock('./documents/document-workspace', () => ({ DocumentWorkspace: () => <div /> }));
vi.mock('./evidence/evidence-workspace', () => ({ EvidenceWorkspace: () => <div /> }));
vi.mock('./settings/settings-page', () => ({ SettingsPage: () => <div /> }));
vi.mock('./tasks/task-calendar-page', () => ({ TaskCalendarPage: () => <div /> }));
vi.mock('./search/global-search-results', () => ({ GlobalSearchResults: ({ onOpenCaseWorkspace }: { onOpenCaseWorkspace: (id: string, tab: 'evidence') => Promise<boolean> }) => <button data-testid="search-view" onClick={() => void onOpenCaseWorkspace('c1', 'evidence')}>定位结果</button> }));

import { App } from './App';

const cases = { get: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  cases.get.mockResolvedValue({ id: 'c1', caseName: '合同纠纷', caseNumber: null, caseType: '民事', status: '审理中', court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-11-17T00:00:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', deletedAt: null });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: {
    system: { getStartupState: vi.fn().mockResolvedValue({ applicationName: '个人律师工作台', dataDirectory: 'C:\\temp', databaseSchemaVersion: 8 }) },
    settings: { get: vi.fn().mockResolvedValue({ theme: 'system' }) },
    cases
  } });
});
afterEach(cleanup);

it('focuses with Ctrl+K and handles Escape in two steps', async () => {
  render(<App />);
  const input = await screen.findByPlaceholderText('搜索案件、客户、文书、证据或争议焦点');
  await userEvent.keyboard('{Control>}k{/Control}');
  expect(document.activeElement).toBe(input);
  await userEvent.type(input, '银行');
  await userEvent.keyboard('{Enter}');
  expect(await screen.findByTestId('search-view')).toBeTruthy();

  await userEvent.keyboard('{Escape}');
  expect((input as HTMLInputElement).value).toBe('');
  expect(document.activeElement).toBe(input);
  expect(screen.getByTestId('search-view')).toBeTruthy();

  await userEvent.keyboard('{Escape}');
  expect(await screen.findByTestId('dashboard')).toBeTruthy();
  expect(document.activeElement).not.toBe(input);
});

it('opens the case detail using the requested search workspace tab', async () => {
  render(<App />);
  const input = await screen.findByPlaceholderText('搜索案件、客户、文书、证据或争议焦点');
  await userEvent.type(input, '银行');
  await userEvent.keyboard('{Enter}');
  await userEvent.click(await screen.findByTestId('search-view'));

  expect(cases.get).toHaveBeenCalledWith('c1');
  expect((await screen.findByTestId('case-detail')).textContent).toBe('evidence');
});

it('guards main navigation and search navigation when a case draft is dirty', async () => {
  render(<App />);
  await userEvent.click(await screen.findByTestId('dashboard'));
  const draft = screen.getByLabelText('案件草稿');
  await userEvent.type(draft, '尚未保存');
  await userEvent.click(screen.getByRole('button', { name: '客户' }));
  expect(await screen.findByRole('dialog', { name: '未保存的修改' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect((draft as HTMLInputElement).value).toBe('尚未保存');
  await userEvent.click(screen.getByRole('button', { name: '客户' }));
  await userEvent.click(screen.getByRole('button', { name: '放弃修改' }));
  expect(await screen.findByTestId('client-list')).toBeTruthy();

  await userEvent.click(screen.getByRole('button', { name: '工作台' }));
  await userEvent.click(await screen.findByTestId('dashboard'));
  await userEvent.type(screen.getByLabelText('案件草稿'), '搜索前草稿');
  const search = screen.getByPlaceholderText('搜索案件、客户、文书、证据或争议焦点');
  await userEvent.type(search, '银行');
  await userEvent.keyboard('{Enter}');
  expect(await screen.findByRole('dialog', { name: '未保存的修改' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '放弃修改' }));
  expect(await screen.findByTestId('search-view')).toBeTruthy();
});
