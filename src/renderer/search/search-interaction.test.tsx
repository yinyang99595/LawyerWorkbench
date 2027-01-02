// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../cases/case-detail', () => ({ CaseDetail: ({ id }: { id?: string }) => <div data-testid="case-detail">{id}</div> }));
vi.mock('../cases/case-form', () => ({ CaseForm: () => <div /> }));
vi.mock('../cases/case-workspace', async () => {
  return {
    CaseWorkspace: ({ selected }: { selected?: { id: string } }) => selected
      ? <div data-testid="case-detail">{selected.id}</div>
      : <div data-testid="workspace-empty" />
  };
});
vi.mock('../clients/client-detail', () => ({ ClientDetail: () => <div data-testid="client-detail" /> }));
vi.mock('../clients/client-form', () => ({ ClientForm: () => <div /> }));
vi.mock('../clients/client-list', () => ({ ClientList: () => <div /> }));
vi.mock('../dashboard/case-dashboard', () => ({ CaseDashboardView: () => <div data-testid="dashboard" /> }));
vi.mock('../documents/document-workspace', () => ({ DocumentWorkspace: () => <div /> }));
vi.mock('../evidence/evidence-workspace', () => ({ EvidenceWorkspace: () => <div /> }));
vi.mock('../settings/settings-page', () => ({ SettingsPage: () => <div /> }));
vi.mock('../tasks/task-calendar-page', () => ({ TaskCalendarPage: () => <div /> }));

import { App } from '../App';

function caseRecord(id: string, caseName: string) {
  return { id, caseName, caseNumber: null, caseType: '民事', status: '审理中', court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null };
}
const emptyList = { items: [], total: 0, limit: 20, offset: 0 };
const api = {
  cases: { list: vi.fn(), get: vi.fn() },
  clients: { list: vi.fn(), get: vi.fn() },
  documents: { list: vi.fn() },
  evidence: { searchGlobal: vi.fn() },
  tasks: { list: vi.fn() },
  calendar: { search: vi.fn() }
};

beforeEach(() => {
  vi.clearAllMocks();
  api.cases.list.mockResolvedValue(emptyList);
  api.clients.list.mockResolvedValue(emptyList);
  api.documents.list.mockResolvedValue(emptyList);
  api.evidence.searchGlobal.mockResolvedValue({ evidence: [], issues: [] });
  api.tasks.list.mockResolvedValue(emptyList);
  api.calendar.search.mockResolvedValue([]);
  api.cases.get.mockImplementation(async (id: string) => caseRecord(id, id));
  api.clients.get.mockResolvedValue({ id: 'client-1', name: '客户', deletedAt: null });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: {
    system: { getStartupState: vi.fn().mockResolvedValue({ applicationName: '个人律师工作台', dataDirectory: 'C:\\temp', databaseSchemaVersion: 11 }) },
    settings: { get: vi.fn().mockResolvedValue({ theme: 'system' }), markRead: vi.fn().mockResolvedValue(undefined) },
    assistant: { options: vi.fn(), history: vi.fn().mockResolvedValue({ threadId: null, messages: [] }), onEvent: vi.fn().mockReturnValue(() => undefined), send: vi.fn(), cancel: vi.fn(), rebuildIndex: vi.fn() },
    ...api
  } });
});
afterEach(cleanup);

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const strong = (text: string) => (_: string, element: Element | null) => element?.tagName === 'STRONG' && element.textContent === text;

async function openSearchInput() {
  const trigger = await screen.findByRole('button', { name: /全局搜索/ });
  fireEvent.click(trigger);
  return screen.findByPlaceholderText('搜索案件、客户、文书、证据或争议焦点');
}

async function enterSearch(text: string) {
  const input = await openSearchInput();
  fireEvent.change(input, { target: { value: text } });
  fireEvent.submit(input.closest('form') as HTMLFormElement);
  return input;
}

it('搜索输入防抖 200ms 上下界、Enter 立即查询、输入法组合期间不请求、清空立即清空结果（fake timers）', async () => {
  render(<App />);
  const input = await openSearchInput();
  vi.useFakeTimers();
  const advance = async (ms: number) => {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  };
  const flush = async () => {
    await act(async () => {
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
    });
  };
  try {
    // Enter 首次提交立即进入搜索并查询，不等待 200ms 防抖。
    fireEvent.change(input, { target: { value: '甲' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await flush();
    expect(api.cases.list).toHaveBeenCalledWith(expect.objectContaining({ query: '甲' }));
    expect(api.cases.list).toHaveBeenCalledTimes(1);
    await advance(260);
    await flush();
    expect(api.cases.list).toHaveBeenCalledTimes(1);

    // 搜索视图内输入：199ms 不得发起请求，200ms 才发起。
    api.cases.list.mockClear();
    fireEvent.change(input, { target: { value: '甲乙' } });
    await advance(199);
    expect(api.cases.list).not.toHaveBeenCalled();
    await advance(1);
    await flush();
    expect(api.cases.list).toHaveBeenCalledWith(expect.objectContaining({ query: '甲乙' }));
    expect(api.cases.list).toHaveBeenCalledTimes(1);

    // 组合输入期间不请求，组合结束后重新走 200ms 防抖。
    api.cases.list.mockClear();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '甲乙丙' } });
    await advance(260);
    expect(api.cases.list).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input, { data: '丙' });
    await advance(199);
    expect(api.cases.list).not.toHaveBeenCalled();
    await advance(1);
    await flush();
    expect(api.cases.list).toHaveBeenCalledWith(expect.objectContaining({ query: '甲乙丙' }));
    expect(api.cases.list).toHaveBeenCalledTimes(1);

    // 防抖等待期间按 Enter 立即提交，原防抖计时器不得重复发起。
    api.cases.list.mockClear();
    fireEvent.change(input, { target: { value: '丁' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await flush();
    expect(api.cases.list).toHaveBeenCalledWith(expect.objectContaining({ query: '丁' }));
    expect(api.cases.list).toHaveBeenCalledTimes(1);
    await advance(260);
    await flush();
    expect(api.cases.list).toHaveBeenCalledTimes(1);

    input.focus();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByPlaceholderText('搜索案件、客户、文书、证据或争议焦点')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /全局搜索/ }));
  } finally {
    vi.useRealTimers();
  }
});

it('查询变化时保留旧结果并标注“正在更新…”，新结果到达淡入替换；旧请求迟到不覆盖新结果；失败显示错误', async () => {
  api.cases.list.mockImplementation(({ query }: { query: string }) => {
    if (query === '甲') return Promise.resolve({ ...emptyList, items: [caseRecord('case-a', '甲案结果')], total: 1 });
    if (query === '乙') return Promise.resolve({ ...emptyList, items: [caseRecord('case-b', '乙案结果')], total: 1 });
    return Promise.resolve(emptyList);
  });
  render(<App />);
  const input = await enterSearch('甲');
  await screen.findByText(strong('甲案结果'));

  let resolveYi: ((value: unknown) => void) | undefined;
  api.cases.list.mockImplementationOnce(({ query }: { query: string }) => query === '乙' ? new Promise((resolve) => { resolveYi = resolve; }) : Promise.resolve(emptyList));
  fireEvent.change(input, { target: { value: '乙' } });
  await waitFor(() => expect(screen.getByText('正在更新…')).toBeTruthy(), { timeout: 1200 });
  expect(screen.getByText(strong('甲案结果'))).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('“甲”的搜索结果');
  expect(document.querySelector('.search-result-groups')?.getAttribute('aria-busy')).toBe('true');
  await act(async () => { resolveYi?.({ ...emptyList, items: [caseRecord('case-b', '乙案结果')], total: 1 }); });
  await screen.findByText(strong('乙案结果'));
  expect(screen.queryByText(strong('甲案结果'))).toBeNull();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('“乙”的搜索结果');
  expect(document.querySelector('.search-result-groups')?.classList.contains('search-results-enter')).toBe(true);

  // 旧请求比新请求更晚返回，不能覆盖新请求结果。
  let resolveOld: ((value: unknown) => void) | undefined;
  let resolveNew: ((value: unknown) => void) | undefined;
  api.cases.list.mockImplementation(({ query }: { query: string }) => {
    if (query === '旧') return new Promise((resolve) => { resolveOld = resolve; });
    if (query === '新') return new Promise((resolve) => { resolveNew = resolve; });
    return Promise.resolve(emptyList);
  });
  fireEvent.change(input, { target: { value: '旧' } });
  fireEvent.submit(input.closest('form') as HTMLFormElement);
  await waitFor(() => expect(resolveOld).toBeTruthy());
  fireEvent.change(input, { target: { value: '新' } });
  fireEvent.submit(input.closest('form') as HTMLFormElement);
  await waitFor(() => expect(resolveNew).toBeTruthy());
  await act(async () => { resolveNew?.({ ...emptyList, items: [caseRecord('case-new', '新查询结果')], total: 1 }); });
  await screen.findByText(strong('新查询结果'));
  await act(async () => { resolveOld?.({ ...emptyList, items: [caseRecord('case-old', '旧查询结果')], total: 1 }); });
  await delay(20);
  expect(screen.getByText(strong('新查询结果'))).toBeTruthy();
  expect(screen.queryByText(strong('旧查询结果'))).toBeNull();

  api.cases.list.mockRejectedValueOnce(new Error('boom'));
  fireEvent.change(input, { target: { value: '坏' } });
  fireEvent.submit(input.closest('form') as HTMLFormElement);
  await screen.findByText('搜索失败，请稍后重试。');
});

it('搜索键盘导航：焦点留在输入框，aria-activedescendant 指向当前结果，显示第 k/n 项，查询变化重置索引，Enter 打开当前项', async () => {
  api.cases.list.mockImplementation(({ query }: { query: string }) => query === '银行'
    ? Promise.resolve({ ...emptyList, items: [caseRecord('case-1', '银行合同纠纷'), caseRecord('case-2', '银行借贷纠纷')], total: 2 })
    : Promise.resolve(emptyList));
  api.clients.list.mockImplementation(({ query }: { query: string }) => query === '银行'
    ? Promise.resolve({ ...emptyList, items: [{ id: 'client-1', name: '银行客户', clientType: '企业' }], total: 1 })
    : Promise.resolve(emptyList));
  render(<App />);
  const input = await enterSearch('银行');
  await screen.findByText(strong('银行合同纠纷'));
  expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  input.focus();

  fireEvent.keyDown(input, { key: 'ArrowDown' });
  const firstId = 'search-result-case-case-1';
  expect(input.getAttribute('aria-activedescendant')).toBe(firstId);
  expect(document.getElementById(firstId)?.getAttribute('aria-current')).toBe('true');
  expect(screen.getByText('第 1/3 项 · 案件 · 银行合同纠纷')).toBeTruthy();
  expect(document.activeElement).toBe(input);

  fireEvent.keyDown(input, { key: 'ArrowDown' });
  const secondId = 'search-result-case-case-2';
  expect(input.getAttribute('aria-activedescendant')).toBe(secondId);
  expect(screen.getByText('第 2/3 项 · 案件 · 银行借贷纠纷')).toBeTruthy();
  expect(document.getElementById(firstId)?.getAttribute('aria-current')).toBeNull();

  fireEvent.keyDown(input, { key: 'ArrowUp' });
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  const thirdId = 'search-result-client-client-1';
  expect(input.getAttribute('aria-activedescendant')).toBe(thirdId);
  expect(screen.getByText('第 3/3 项 · 客户 · 银行客户')).toBeTruthy();

  // 查询变化后重置索引与当前项。
  let resolveOther: ((value: unknown) => void) | undefined;
  api.cases.list.mockImplementationOnce(() => new Promise((resolve) => { resolveOther = resolve; }));
  fireEvent.change(input, { target: { value: '其他' } });
  fireEvent.submit(input.closest('form') as HTMLFormElement);
  await waitFor(() => expect(input.hasAttribute('aria-activedescendant')).toBe(false));
  expect(screen.queryByText(/第 \d+\/\d+ 项/)).toBeNull();
  await act(async () => { resolveOther?.({ ...emptyList, items: [caseRecord('case-3', '其他案件'), caseRecord('case-4', '其他案件二')], total: 2 }); });
  await screen.findByText(strong('其他案件二'));

  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(screen.getByText('第 2/2 项 · 案件 · 其他案件二')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(await screen.findByTestId('case-detail')).toBeTruthy();
  expect(screen.getByTestId('case-detail').textContent).toBe('case-4');
});

it('顶栏搜索默认收为胶囊入口：槽位固定、aria 状态完整；Ctrl+K 展开或全选已有输入，Esc 收起并归还焦点且保留关键词', async () => {
  render(<App />);
  const trigger = await screen.findByRole('button', { name: /全局搜索/ });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(trigger.getAttribute('aria-controls')).toBe('global-search-input');
  expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Control+K');
  expect(trigger.closest('.global-search-slot')).toBeTruthy();
  expect(screen.queryByPlaceholderText('搜索案件、客户、文书、证据或争议焦点')).toBeNull();

  await userEvent.keyboard('{Control>}k{/Control}');
  const input = (await screen.findByPlaceholderText('搜索案件、客户、文书、证据或争议焦点')) as HTMLInputElement;
  expect(input.id).toBe('global-search-input');
  expect(document.activeElement).toBe(input);
  expect(input.closest('form.global-search')?.classList.contains('expanded')).toBe(true);
  await userEvent.type(input, '交付');
  input.setSelectionRange(0, 0);

  await userEvent.keyboard('{Control>}k{/Control}');
  expect(document.activeElement).toBe(input);
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(2);

  await userEvent.keyboard('{Escape}');
  expect(screen.queryByPlaceholderText('搜索案件、客户、文书、证据或争议焦点')).toBeNull();
  const collapsed = screen.getByRole('button', { name: /全局搜索/ });
  expect(collapsed.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(collapsed);
  await userEvent.click(collapsed);
  const reopened = await screen.findByPlaceholderText('搜索案件、客户、文书、证据或争议焦点');
  expect((reopened as HTMLInputElement).value).toBe('交付');
});