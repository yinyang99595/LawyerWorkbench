// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultUiPreferences, type HomeModuleSetting, type UiPreferences } from '../../shared/ui-preferences';
import { CaseDashboardView } from './case-dashboard';

const today = '2026-12-21';
const caseRecord = { id: 'case-a', caseName: '供应合同纠纷', caseNumber: '（2026）沪01民初1号', caseType: '合同', status: '审理中', court: '上海市第一中级人民法院', judge: null, filingDate: null, hearingDate: '2026-12-24', amount: null, description: null, notes: null, primaryClientId: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null };
const dashboardData = {
  today,
  currentCaseCount: 2, inProgressCaseCount: 1,
  upcomingHearings: [caseRecord],
  recentCases: [caseRecord],
  deadlines: [
    { id: 'task-today', title: '核对材料', dueDate: today, caseId: 'case-a', caseName: '供应合同纠纷' },
    { id: 'task-late', title: '昨日任务', dueDate: '2026-12-20', caseId: null, caseName: null },
    { id: 'task-soon', title: '明日任务', dueDate: '2026-12-22', caseId: null, caseName: null }
  ],
  appointments: [{ id: 'event-1', title: '证据交换', startAt: '2026-12-21T09:30:00.000Z', caseId: 'case-a', caseName: '供应合同纠纷' }]
};
const documentRecord = { id: 'doc-1', caseId: 'case-a', title: '起诉状', documentType: '起诉状', documentDate: null, status: '草稿', description: null, notes: null, storageKey: 'k', originalFileName: 'qzs.pdf', mimeType: 'application/pdf', fileSize: 1024, sha256: 'x', archivedAt: null, createdAt: '2026-12-19T00:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z', deletedAt: null, caseName: '供应合同纠纷' };

const cases = { getDashboard: vi.fn(), get: vi.fn(), list: vi.fn() };
const clients = { getDashboard: vi.fn(), get: vi.fn() };
const dashboard = { get: vi.fn() };
const documents = { list: vi.fn() };
const tasks = { setStatus: vi.fn() };
const uiPrefs = { get: vi.fn(), update: vi.fn() };

let stored: UiPreferences;
beforeEach(() => {
  vi.clearAllMocks();
  stored = defaultUiPreferences();
  cases.getDashboard.mockResolvedValue(dashboardData);
  cases.get.mockResolvedValue(null);
  clients.getDashboard.mockResolvedValue({ totalClientCount: 3, recentUpdatedClients: [{ id: 'cl-1', name: '客户甲', clientType: '公司', caseCount: 2 }] });
  clients.get.mockResolvedValue(null);
  dashboard.get.mockResolvedValue({ evidenceCount: 3, pendingEvidenceCount: 2, issueCount: 4, unresolvedIssueCount: 3, recentEvidence: [{ id: 'e1', case_id: 'case-a', case_name: '供应合同纠纷', title: '银行流水' }], recentIssues: [{ id: 'i1', case_id: 'case-a', case_name: '供应合同纠纷', title: '是否付款' }] });
  documents.list.mockResolvedValue({ items: [documentRecord], total: 1 });
  tasks.setStatus.mockResolvedValue(undefined);
  uiPrefs.get.mockImplementation(async () => stored);
  uiPrefs.update.mockImplementation(async (patch: Partial<UiPreferences>) => { stored = { ...stored, ...patch }; return stored; });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, clients, dashboard, documents, tasks, uiPrefs } });
});
afterEach(cleanup);

const baseProps = { onCreate: vi.fn(), onOpen: vi.fn(), onBrowse: vi.fn(), onBrowseClients: vi.fn(), onOpenClient: vi.fn(), onOpenCaseTarget: vi.fn() };

it('renders timeline, deadline summary, evidence data and recent documents from Preload', async () => {
  render(<CaseDashboardView {...baseProps} />);
  expect(await screen.findByText('今日时间线')).toBeTruthy();
  expect(screen.getByText('核对材料')).toBeTruthy();
  expect(screen.getByText('证据交换')).toBeTruthy();
  expect(screen.getByText('昨日任务')).toBeTruthy();
  expect(screen.getByText('3 / 2')).toBeTruthy();
  expect(screen.getByText('4 / 3')).toBeTruthy();
  expect(screen.getByText('银行流水')).toBeTruthy();
  expect(screen.getByText('起诉状')).toBeTruthy();
  expect(screen.getByText('客户甲')).toBeTruthy();
  expect(dashboard.get).toHaveBeenCalledOnce();
  expect(documents.list).toHaveBeenCalledOnce();
});

it('completes a task with an undo offer and restores it on undo', async () => {
  render(<CaseDashboardView {...baseProps} />);
  const check = await screen.findByLabelText('完成核对材料');
  await userEvent.click(check);
  await waitFor(() => expect(tasks.setStatus).toHaveBeenCalledWith('task-today', '已完成'));
  expect(await screen.findByText(/已完成「核对材料」/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /撤销/ }));
  await waitFor(() => expect(tasks.setStatus).toHaveBeenCalledWith('task-today', '待处理'));
  await waitFor(() => expect(screen.queryByText(/已完成「核对材料」/)).toBeNull());
});

it('keeps the failed completion visible and lets the user retry', async () => {
  tasks.setStatus.mockRejectedValueOnce(new Error());
  render(<CaseDashboardView {...baseProps} />);
  const check = await screen.findByLabelText('完成核对材料');
  await userEvent.click(check);
  expect(await screen.findByText(/任务完成失败/)).toBeTruthy();
  await userEvent.click(check);
  await waitFor(() => expect(tasks.setStatus).toHaveBeenCalledTimes(2));
});

it('opens the case task tab at the deadline item and the document tab from recent documents', async () => {
  const onOpenCaseTarget = vi.fn();
  render(<CaseDashboardView {...baseProps} onOpenCaseTarget={onOpenCaseTarget} />);
  await userEvent.click(await screen.findByText('核对材料'));
  expect(onOpenCaseTarget).toHaveBeenCalledWith('case-a', 'tasks', 'task-today');
  await userEvent.click(screen.getByText('起诉状'));
  expect(onOpenCaseTarget).toHaveBeenCalledWith('case-a', 'documents', 'doc-1');
  await userEvent.click(screen.getByText('银行流水'));
  expect(onOpenCaseTarget).toHaveBeenCalledWith('case-a', 'evidence', 'e1');
});

it('persists module hide, move and reset through uiPrefs in edit mode', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<CaseDashboardView {...baseProps} />);
  await userEvent.click(await screen.findByRole('button', { name: /编辑布局/ }));
  await userEvent.click(screen.getByRole('button', { name: '隐藏到期事项' }));
  await waitFor(() => expect(uiPrefs.update).toHaveBeenCalled());
  const hideCall = uiPrefs.update.mock.calls.at(-1)?.[0];
  expect(hideCall?.home?.find((module: HomeModuleSetting) => module.id === 'deadlines')?.visible).toBe(false);
  await waitFor(() => expect(screen.queryByText('已逾期')).toBeNull());
  await userEvent.click(screen.getByRole('button', { name: '显示到期事项' }));
  await waitFor(() => expect(uiPrefs.update.mock.calls.at(-1)?.[0]?.home?.find((module: HomeModuleSetting) => module.id === 'deadlines')?.visible).toBe(true));
  await userEvent.click(screen.getByRole('button', { name: /恢复默认布局/ }));
  await userEvent.click(screen.getByRole('button', { name: '确认恢复' }));
  await waitFor(() => expect(uiPrefs.update.mock.calls.at(-1)?.[0]?.home).toEqual(defaultUiPreferences().home));
  confirm.mockRestore();
});

it('falls back to the default layout when uiPrefs or documents are unavailable', async () => {
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, clients, dashboard, tasks } });
  render(<CaseDashboardView {...baseProps} />);
  expect(await screen.findByText('今日时间线')).toBeTruthy();
  expect(screen.getByText('核对材料')).toBeTruthy();
  expect(screen.getByText('统计概览')).toBeTruthy();
});