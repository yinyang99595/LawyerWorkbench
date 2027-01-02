// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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
const documents = { get: vi.fn(), readContent: vi.fn() };
const assistant = {
  options: vi.fn(), prepare: vi.fn(), send: vi.fn(), cancel: vi.fn(), history: vi.fn(), rebuildIndex: vi.fn(), onEvent: vi.fn()
};

beforeEach(() => {
  vi.clearAllMocks();
  cases.get.mockResolvedValue({ id: 'c1', caseName: '合同纠纷', caseNumber: null, caseType: '民事', status: '审理中', court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-11-17T00:00:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', deletedAt: null });
  assistant.options.mockResolvedValue({ configured: true, provider: 'deepseek', providerLabel: 'DeepSeek', baseUrl: 'https://api.deepseek.com', defaultModel: 'deepseek-flash', models: [{ value: 'deepseek-flash', label: 'DeepSeek Flash' }], caseId: null, caseName: null, documents: [], evidence: [], disclaimer: 'AI 生成内容 / 草稿，需要人工审核' });
  assistant.history.mockResolvedValue({ threadId: null, messages: [] });
  assistant.onEvent.mockReturnValue(() => undefined);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: {
    system: { getStartupState: vi.fn().mockResolvedValue({ applicationName: '个人律师工作台', dataDirectory: 'C:\\temp', databaseSchemaVersion: 11 }) },
    settings: { get: vi.fn().mockResolvedValue({ theme: 'system' }) },
    cases,
    documents,
    assistant
  } });
});
afterEach(cleanup);

it('Ctrl+K 展开搜索胶囊并聚焦，Esc 收起并归还焦点；入口上再次 Esc 返回上一页', async () => {
  render(<App />);
  expect(await screen.findByRole('button', { name: /全局搜索/ })).toBeTruthy();
  expect(screen.queryByPlaceholderText('搜索案件、客户、文书、证据或争议焦点')).toBeNull();
  await userEvent.keyboard('{Control>}k{/Control}');
  const input = await screen.findByPlaceholderText('搜索案件、客户、文书、证据或争议焦点');
  expect(document.activeElement).toBe(input);
  await userEvent.type(input, '银行');
  await userEvent.keyboard('{Enter}');
  expect(await screen.findByTestId('search-view')).toBeTruthy();

  await userEvent.keyboard('{Escape}');
  expect(screen.queryByPlaceholderText('搜索案件、客户、文书、证据或争议焦点')).toBeNull();
  const trigger = screen.getByRole('button', { name: /全局搜索/ });
  expect(document.activeElement).toBe(trigger);
  expect(screen.getByTestId('search-view')).toBeTruthy();

  await userEvent.keyboard('{Escape}');
  expect(await screen.findByTestId('dashboard')).toBeTruthy();
  expect(document.activeElement).not.toBe(input);
});

it('opens the case detail using the requested search workspace tab', async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /全局搜索/ }));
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
  await userEvent.click(screen.getByRole('button', { name: /全局搜索/ }));
  const search = await screen.findByPlaceholderText('搜索案件、客户、文书、证据或争议焦点');
  await userEvent.type(search, '银行');
  await userEvent.keyboard('{Enter}');
  expect(await screen.findByRole('dialog', { name: '未保存的修改' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '放弃修改' }));
  expect(await screen.findByTestId('search-view')).toBeTruthy();
});

it('opens AI assistant with Ctrl+Shift+A, jumps from a citation chip to the highlighted reader and returns without re-requesting', async () => {
  const source = { number: 1, key: 'document:d1:0', sourceType: 'document', sourceId: 'd1', chunkIndex: 0, title: '交付说明', caseId: 'c1', caseName: '合同纠纷', locator: '第 1 段', excerpt: '材料甲记载 5 月 8 日交付。' };
  assistant.history.mockResolvedValue({ threadId: 't1', messages: [
    { id: 'u1', threadId: 't1', role: 'user', content: '交付日期是什么', status: 'complete', mode: 'deepseek', sources: [], citedNumbers: [], invalidNumbers: [], unverifiedCount: 0, createdAt: '2026-12-27T04:00:00.000Z' },
    { id: 'a1', threadId: 't1', role: 'assistant', content: '材料甲记载 5 月 8 日交付 [S1]。', status: 'complete', mode: 'deepseek', sources: [source], citedNumbers: [1], invalidNumbers: [], unverifiedCount: 0, createdAt: '2026-12-27T04:00:01.000Z' }
  ] });
  documents.get.mockResolvedValue({ id: 'd1', caseId: 'c1', caseName: '合同纠纷', title: '交付说明', documentType: '书证', documentDate: null, status: '已定稿', description: null, notes: null, storageKey: 'k', originalFileName: '交付说明.txt', mimeType: 'text/plain', fileSize: 42, sha256: 'x', archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null });
  documents.readContent.mockResolvedValue({ content: '前文内容。\n材料甲记载 5 月 8 日交付。\n后文内容。', mimeType: 'text/plain', fileSize: 42 });
  render(<App />);
  await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
  expect(await screen.findByLabelText('AI 小助理')).toBeTruthy();
  await waitFor(() => expect(assistant.history).toHaveBeenCalledWith({ scope: 'workspace', caseId: null }));
  await userEvent.click(await screen.findByRole('button', { name: '[S1]' }));
  const reader = await screen.findByRole('dialog', { name: '专注阅读：交付说明' });
  expect(reader.querySelector('mark.assistant-source-highlight')?.textContent).toBe('材料甲记载 5 月 8 日交付。');
  expect(assistant.prepare).not.toHaveBeenCalled();
  expect(assistant.send).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: '返回刚才的回答' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '专注阅读：交付说明' })).toBeNull());
  expect(screen.getByLabelText('AI 小助理')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '返回刚才的回答' })).toBeNull();
  expect(await screen.findByRole('button', { name: '[S1]' })).toBeTruthy();
  expect(assistant.prepare).not.toHaveBeenCalled();
  expect(assistant.send).not.toHaveBeenCalled();

  await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
  await waitFor(() => expect(screen.queryByLabelText('AI 小助理')).toBeNull());
});

it('AI 后台完成：不自动打开抽屉，顶栏显示已完成，提示不含回答正文，点击“查看”才打开', async () => {
  let emit: (event: unknown) => void = () => undefined;
  assistant.onEvent.mockImplementation((listener: (event: unknown) => void) => { emit = listener; return () => undefined; });
  assistant.send.mockImplementation(() => new Promise(() => undefined));
  const { container } = render(<App />);
  await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
  await screen.findByLabelText('AI 小助理');
  const textarea = await screen.findByLabelText('向 AI 小助理提问');
  await userEvent.type(textarea, '总结交付时间');
  await userEvent.click(screen.getByRole('button', { name: /发送/ }));
  await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(1));
  const requestId = (assistant.send.mock.calls[0][0] as { requestId: string }).requestId;
  const trigger = container.querySelector('.assistant-trigger') as HTMLButtonElement;
  expect(trigger.getAttribute('aria-label')).toContain('正在生成');
  expect(trigger.getAttribute('aria-busy')).toBe('true');
  await userEvent.click(screen.getByRole('button', { name: '关闭 AI 小助理' }));
  await waitFor(() => expect(screen.queryByLabelText('AI 小助理')).toBeNull());

  const answer = '后台完成的完整回答正文不应出现在提示中-7788';
  const completed = { id: 'ans-bg', threadId: 't1', role: 'assistant', content: answer, status: 'complete', mode: 'deepseek', sources: [], citedNumbers: [], invalidNumbers: [], unverifiedCount: 0, createdAt: '2026-12-31T04:00:01.000Z' };
  assistant.history.mockResolvedValue({ threadId: 't1', messages: [completed] });
  act(() => { emit({ requestId, type: 'complete', message: completed }); });
  await waitFor(() => expect(trigger.getAttribute('aria-label')).toContain('已完成'));
  const notice = container.querySelector('.assistant-background-notice') as HTMLElement;
  expect(notice.textContent).toContain('AI 回答已完成');
  expect(notice.textContent).not.toContain(answer);
  expect(screen.queryByLabelText('AI 小助理')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '查看' }));
  expect(await screen.findByLabelText('AI 小助理')).toBeTruthy();
  expect(await screen.findByText(new RegExp(answer))).toBeTruthy();
});

it('AI 后台提示可关闭，关闭后提示占位移除但顶栏状态与简洁 role=status 保留（不含正文）', async () => {
  let emit: (event: unknown) => void = () => undefined;
  assistant.onEvent.mockImplementation((listener: (event: unknown) => void) => { emit = listener; return () => undefined; });
  assistant.send.mockImplementation(() => new Promise(() => undefined));
  assistant.history.mockResolvedValue({ threadId: null, messages: [] });
  const { container } = render(<App />);
  await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
  await screen.findByLabelText('AI 小助理');
  await userEvent.type(await screen.findByLabelText('向 AI 小助理提问'), '后台提示关闭测试');
  await userEvent.click(screen.getByRole('button', { name: /发送/ }));
  await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(1));
  const requestId = (assistant.send.mock.calls.at(-1)?.[0] as { requestId: string }).requestId;
  await userEvent.click(screen.getByRole('button', { name: '关闭 AI 小助理' }));
  act(() => { emit({ requestId, type: 'error', message: '网络中断' }); });
  const notice = await waitFor(() => {
    const element = container.querySelector('.assistant-background-notice') as HTMLElement | null;
    expect(element).toBeTruthy();
    return element as HTMLElement;
  });
  expect(notice.textContent).toContain('AI 回答生成失败');
  await userEvent.click(screen.getByRole('button', { name: '关闭后台状态提示' }));
  expect(container.querySelector('.assistant-background-notice')).toBeNull();
  const trigger = container.querySelector('.assistant-trigger') as HTMLButtonElement;
  expect(trigger.getAttribute('aria-label')).toContain('生成失败');
  const statusRegions = Array.from(container.querySelectorAll('[role="status"]'));
  expect(statusRegions.some((element) => element.textContent === 'AI 回答生成失败')).toBe(true);
  expect(statusRegions.every((element) => !element.textContent?.includes('网络中断'))).toBe(true);
});

it('AI 后台失败/停止各有克制提示，且旧请求完成不能覆盖新请求状态', async () => {  for (const item of [
    { type: 'error', message: '网络中断', phaseLabel: '生成失败', noticeText: 'AI 回答生成失败' },
    { type: 'cancelled', phaseLabel: '已停止', noticeText: 'AI 回答已停止' }
  ]) {
    let emit: (event: unknown) => void = () => undefined;
    assistant.onEvent.mockImplementation((listener: (event: unknown) => void) => { emit = listener; return () => undefined; });
    assistant.send.mockImplementation(() => new Promise(() => undefined));
    assistant.history.mockResolvedValue({ threadId: null, messages: [] });
    const { container } = render(<App />);
    await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
    await screen.findByLabelText('AI 小助理');
    await userEvent.type(await screen.findByLabelText('向 AI 小助理提问'), `问题-${item.type}`);
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(1));
    const requestId = (assistant.send.mock.calls[0][0] as { requestId: string }).requestId;
    await userEvent.click(screen.getByRole('button', { name: '关闭 AI 小助理' }));
    act(() => {
      if (item.type === 'error') emit({ requestId, type: 'error', message: item.message });
      else emit({ requestId, type: 'cancelled', message: { id: 'stop', threadId: 't1', role: 'assistant', content: '部分', status: 'stopped', mode: 'deepseek', sources: [], citedNumbers: [], invalidNumbers: [], unverifiedCount: 0, createdAt: '2026-12-31T04:00:01.000Z' } });
    });
    const trigger = container.querySelector('.assistant-trigger') as HTMLButtonElement;
    await waitFor(() => expect(trigger.getAttribute('aria-label')).toContain(item.phaseLabel));
    const notice = container.querySelector('.assistant-background-notice') as HTMLElement;
    expect(notice.textContent).toContain(item.noticeText);
    cleanup();
    vi.clearAllMocks();
    assistant.options.mockResolvedValue({ configured: true, provider: 'deepseek', providerLabel: 'DeepSeek', baseUrl: 'https://api.deepseek.com', defaultModel: 'deepseek-flash', models: [{ value: 'deepseek-flash', label: 'DeepSeek Flash' }], caseId: null, caseName: null, documents: [], evidence: [], disclaimer: 'AI 生成内容 / 草稿，需要人工审核' });
    assistant.onEvent.mockReturnValue(() => undefined);
  }

  // 旧请求完成事件不得覆盖新请求状态。
  let emit: (event: unknown) => void = () => undefined;
  assistant.onEvent.mockImplementation((listener: (event: unknown) => void) => { emit = listener; return () => undefined; });
  assistant.send.mockImplementation(() => new Promise(() => undefined));
  assistant.history.mockResolvedValue({ threadId: null, messages: [] });
  const { container } = render(<App />);
  await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
  await screen.findByLabelText('AI 小助理');
  const textarea = await screen.findByLabelText('向 AI 小助理提问');
  await userEvent.type(textarea, '第一个问题');
  await userEvent.click(screen.getByRole('button', { name: /发送/ }));
  await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(1));
  const firstId = (assistant.send.mock.calls[0][0] as { requestId: string }).requestId;
  act(() => { emit({ requestId: firstId, type: 'cancelled', message: { id: 'stop-0', threadId: 't1', role: 'assistant', content: '部分', status: 'stopped', mode: 'deepseek', sources: [], citedNumbers: [], invalidNumbers: [], unverifiedCount: 0, createdAt: '2026-12-31T04:00:01.000Z' } }); });
  await waitFor(() => expect(screen.getByRole('button', { name: /发送/ })).toBeTruthy());
  await userEvent.click(screen.getByRole('button', { name: /发送/ }));
  await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(2));
  const secondId = (assistant.send.mock.calls[1][0] as { requestId: string }).requestId;
  const trigger = container.querySelector('.assistant-trigger') as HTMLButtonElement;
  expect(secondId).not.toBe(firstId);
  expect(trigger.getAttribute('aria-label')).toContain('正在生成');
  act(() => { emit({ requestId: firstId, type: 'complete', message: { id: 'old', threadId: 't1', role: 'assistant', content: '旧回答', status: 'complete', mode: 'deepseek', sources: [], citedNumbers: [], invalidNumbers: [], unverifiedCount: 0, createdAt: '2026-12-31T04:00:01.000Z' } }); });
  expect(trigger.getAttribute('aria-label')).toContain('正在生成');
  expect(container.querySelector('.assistant-background-notice')).toBeNull();
});

it('关闭 AI 小助理后焦点归还真正打开它的元素（失联时回退顶栏按钮），且模态确认框存在时 Ctrl+Shift+A 不叠开', async () => {
  const { container } = render(<App />);
  const opener = await screen.findByRole('button', { name: '客户' });
  opener.focus();
  expect(document.activeElement).toBe(opener);
  await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
  await screen.findByLabelText('AI 小助理');
  const textarea = await screen.findByLabelText('向 AI 小助理提问');
  await waitFor(() => expect(document.activeElement).toBe(textarea));

  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('false'));
  await waitFor(() => expect(document.activeElement).toBe(opener));
  await waitFor(() => expect(screen.queryByLabelText('AI 小助理')).toBeNull());

  // 顶栏按钮打开 → 关闭后回到顶栏按钮。
  const trigger = container.querySelector('.assistant-trigger') as HTMLButtonElement;
  await userEvent.click(trigger);
  await screen.findByLabelText('AI 小助理');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('向 AI 小助理提问')));
  await userEvent.click(screen.getByRole('button', { name: '关闭 AI 小助理' }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await waitFor(() => expect(screen.queryByLabelText('AI 小助理')).toBeNull());

  // 存在模态确认框时全局快捷键不把抽屉叠开。
  const modal = document.createElement('div');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.innerHTML = '<button type="button">模态按钮</button>';
  document.body.appendChild(modal);
  await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
  expect(container.querySelector('.assistant-drawer')).toBeNull();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  modal.remove();
});
