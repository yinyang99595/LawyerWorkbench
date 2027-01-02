// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

function useDynamicDeadlines(list: typeof dashboardData.deadlines) {
  const statuses = new Map<string, string>();
  tasks.setStatus.mockImplementation(async (id: string, status: string) => { statuses.set(id, status); });
  cases.getDashboard.mockImplementation(async () => ({ ...dashboardData, deadlines: list.filter((task) => statuses.get(task.id) !== '已完成') }));
  return statuses;
}

const flushPromises = async () => {
  await act(async () => { for (let index = 0; index < 6; index += 1) await Promise.resolve(); });
};

it('连续完成保留最近 5 条待撤销记录、溢出明确提示、新完成刷新 6 秒并按后进先出逐条撤销', async () => {
  vi.useFakeTimers();
  const list = Array.from({ length: 6 }, (_, index) => ({ id: `t-${index + 1}`, title: `连续任务${index + 1}`, dueDate: today, caseId: null, caseName: null }));
  useDynamicDeadlines(list);
  try {
    render(<CaseDashboardView {...baseProps} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await flushPromises();
    const check = (id: string) => screen.getByLabelText(`完成连续任务${id}`) as HTMLInputElement;
    fireEvent.click(check('1'));
    await flushPromises();
    expect(screen.getByText(/已完成「连续任务1」/)).toBeTruthy();
    let toast = document.querySelector('.undo-toast') as HTMLElement;
    expect(toast.textContent).toContain('剩余 6 秒');
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(toast.textContent).toContain('剩余 4 秒');
    fireEvent.click(check('2'));
    await flushPromises();
    toast = document.querySelector('.undo-toast') as HTMLElement;
    expect(toast.textContent).toContain('已完成「连续任务2」');
    expect(toast.textContent).toContain('还有 1 条待撤销');
    expect(toast.textContent).toContain('剩余 6 秒');
    for (const id of ['3', '4', '5', '6']) {
      fireEvent.click(check(id));
      await flushPromises();
    }
    const overflowNotice = document.querySelector('.undo-toast-notice') as HTMLElement;
    expect(overflowNotice.textContent).toContain('仅保留最近 5 条撤销记录');
    expect(document.querySelector('.undo-toast-message')?.textContent).toContain('连续任务6');
    expect(document.querySelector('.undo-toast-message')?.textContent).toContain('还有 4 条待撤销');

    fireEvent.click(screen.getByRole('button', { name: /撤销/ }));
    await flushPromises();
    await flushPromises();
    expect(tasks.setStatus).toHaveBeenLastCalledWith('t-6', '待处理');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await flushPromises();
    expect(screen.getByText(/已完成「连续任务5」/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /撤销/ }));
    await flushPromises();
    await flushPromises();
    expect(tasks.setStatus).toHaveBeenLastCalledWith('t-5', '待处理');
  } finally {
    vi.useRealTimers();
  }
});

it('组倒计时按真实剩余时间走完，hover/焦点/页面隐藏时暂停，到期移除且不误删任务', async () => {
  vi.useFakeTimers();
  const list = [{ id: 't-pause', title: '暂停任务', dueDate: today, caseId: null, caseName: null }];
  useDynamicDeadlines(list);
  let visibility: DocumentVisibilityState = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  try {
    render(<CaseDashboardView {...baseProps} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await flushPromises();
    fireEvent.click(screen.getByLabelText('完成暂停任务'));
    await flushPromises();
    const toast = document.querySelector('.undo-toast') as HTMLElement;
    expect(toast.textContent).toContain('剩余 6 秒');
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(toast.textContent).toContain('剩余 4 秒');

    fireEvent.mouseOver(toast, { relatedTarget: document.body });
    expect(toast.textContent).toContain('已暂停 · 剩余 4 秒');
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(toast.textContent).toContain('已暂停 · 剩余 4 秒');
    expect(tasks.setStatus).toHaveBeenCalledTimes(1);
    fireEvent.mouseOut(toast, { relatedTarget: document.body });

    const undoButton = within(toast).getByRole('button', { name: /撤销/ });
    act(() => { undoButton.focus(); });
    expect(toast.textContent).toContain('已暂停 · 剩余 4 秒');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(toast.textContent).toContain('已暂停 · 剩余 4 秒');
    act(() => { screen.getByRole('button', { name: '新建案件' }).focus(); });
    await flushPromises();

    visibility = 'hidden';
    fireEvent(document, new Event('visibilitychange'));
    expect(toast.textContent).toContain('已暂停 · 剩余 4 秒');
    await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
    expect(document.querySelector('.undo-toast')).toBeTruthy();
    visibility = 'visible';
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(document.querySelector('.undo-toast')?.textContent).toContain('剩余 1 秒');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(document.querySelector('.undo-toast')).toBeNull();
    expect(tasks.setStatus).toHaveBeenCalledTimes(1);
    expect(screen.getByText('撤销时限已到，已完成任务不再保留撤销入口。')).toBeTruthy();
  } finally {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    vi.useRealTimers();
  }
});

it('撤销失败保留条目与可理解错误，过期后才移除', async () => {
  vi.useFakeTimers();
  const list = [{ id: 't-fail', title: '失败任务', dueDate: today, caseId: null, caseName: null }];
  useDynamicDeadlines(list);
  tasks.setStatus.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('db locked'));
  try {
    render(<CaseDashboardView {...baseProps} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await flushPromises();
    fireEvent.click(screen.getByLabelText('完成失败任务'));
    await flushPromises();
    fireEvent.click(screen.getByRole('button', { name: /撤销/ }));
    await flushPromises();
    expect(document.querySelector('.undo-toast-error')?.textContent).toBe('撤销失败，任务保持已完成，请重试。');
    const toast = document.querySelector('.undo-toast') as HTMLElement;
    expect(toast).toBeTruthy();
    expect(within(toast).getByRole('button', { name: /撤销/ })).toBeTruthy();
    expect((within(toast).getByRole('button', { name: /撤销/ }) as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(document.querySelector('.undo-toast')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('减少动效下完成即移除：焦点移到下一条完成控件，模块无待办时移到模块标题容器；未从该行操作时不抢焦点', async () => {
  document.documentElement.classList.add('reduced-motion');
  const list = [
    { id: 'o-1', title: '逾期任务甲', dueDate: '2026-12-20', caseId: null, caseName: null },
    { id: 'o-2', title: '逾期任务乙', dueDate: '2026-12-20', caseId: null, caseName: null },
    { id: 'o-3', title: '逾期任务丙', dueDate: '2026-12-20', caseId: null, caseName: null }
  ];
  useDynamicDeadlines(list);
  try {
    render(<CaseDashboardView {...baseProps} />);
    await screen.findByText('逾期任务甲');
    const newCase = screen.getByRole('button', { name: '新建案件' });
    newCase.focus();
    // 非该行发起（焦点在外部按钮）：移除后不得抢焦点。
    fireEvent.click(screen.getByLabelText('完成逾期任务甲'));
    await waitFor(() => expect(screen.queryByText('逾期任务甲')).toBeNull());
    expect(document.activeElement).toBe(newCase);

    const second = screen.getByLabelText('完成逾期任务乙') as HTMLInputElement;
    second.focus();
    fireEvent.click(second);
    await waitFor(() => expect(screen.queryByText('逾期任务乙')).toBeNull());
    const third = screen.getByLabelText('完成逾期任务丙') as HTMLInputElement;
    expect(document.activeElement).toBe(third);

    fireEvent.click(third);
    await waitFor(() => expect(screen.queryByText('逾期任务丙')).toBeNull());
    const module = document.querySelector('section[data-module="deadlines"]') as HTMLElement;
    expect(document.activeElement).toBe(module);
    expect(module.tabIndex).toBe(-1);
    expect(module.getAttribute('aria-label')).toBe('到期事项');
    expect(screen.getByText(/今日待办/)).toBeTruthy();
  } finally {
    document.documentElement.classList.remove('reduced-motion');
  }
});