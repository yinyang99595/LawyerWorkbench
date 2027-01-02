// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASSISTANT_DISCLAIMER,
  type AssistantEvent,
  type AssistantMessageView,
  type AssistantOptions,
  type AssistantSource
} from '../../shared/assistant';
import { AssistantDrawer } from './assistant-drawer';
import { assistantCloseDelay, FALLBACK_CLOSE_MS, parseCssTimeMs } from './assistant-motion';

const source: AssistantSource = {
  number: 1,
  key: 'document:doc-1:0',
  sourceType: 'document',
  sourceId: 'doc-1',
  chunkIndex: 0,
  title: '交付说明',
  caseId: 'case-1',
  caseName: '甲案（虚构）',
  locator: '第 1 段',
  excerpt: '材料甲：双方约定并于 5 月 8 日交付货物。'
};

const options: AssistantOptions = {
  configured: true,
  provider: 'deepseek',
  providerLabel: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com',
  defaultModel: 'deepseek-flash',
  models: [
    { value: 'deepseek-flash', label: 'DeepSeek Flash（快速）' },
    { value: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro（深度）' }
  ],
  caseId: 'case-1',
  caseName: '甲案（虚构）',
  documents: [{ id: 'doc-1', title: '交付说明', documentType: '书证', readable: true }],
  evidence: [{ id: 'ev-1', title: '收据原件', evidenceType: '书证' }],
  disclaimer: ASSISTANT_DISCLAIMER
};

function message(overrides: Partial<AssistantMessageView> = {}): AssistantMessageView {
  return {
    id: 'msg-1',
    threadId: 'thread-1',
    role: 'assistant',
    content: '材料甲记载 5 月 8 日交付 [S1]。',
    status: 'complete',
    mode: 'deepseek',
    sources: [source],
    citedNumbers: [1],
    invalidNumbers: [],
    unverifiedCount: 0,
    createdAt: '2026-12-27T04:00:00.000Z',
    ...overrides
  };
}

const assistant = {
  options: vi.fn(),
  send: vi.fn(),
  cancel: vi.fn(),
  history: vi.fn(),
  rebuildIndex: vi.fn(),
  onEvent: vi.fn()
};
let emitEvent: (event: AssistantEvent) => void = () => undefined;

beforeEach(() => {
  vi.clearAllMocks();
  assistant.options.mockResolvedValue(options);
  assistant.history.mockResolvedValue({ threadId: null, messages: [] });
  assistant.cancel.mockResolvedValue(undefined);
  assistant.onEvent.mockImplementation((listener: (event: AssistantEvent) => void) => { emitEvent = listener; return () => undefined; });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { assistant } });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(cleanup);

function renderDrawer(overrides: Partial<React.ComponentProps<typeof AssistantDrawer>> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    currentCase: { id: 'case-1', caseName: '甲案（虚构）' },
    onOpenSource: vi.fn(),
    onReturnToAnswer: vi.fn(),
    returnTick: 0,
    onOpenSettings: vi.fn(),
    ...overrides
  };
  return { props, ...render(<AssistantDrawer {...props} />) };
}

describe('AssistantDrawer', () => {
  it('展示历史回答、仅把有效来源编号做成可点芯片，并支持返回刚才的回答与复制', async () => {
    const historyMessage = message({ content: '材料甲记载 5 月 8 日交付 [S1]。\n另一说法 [S99]。', invalidNumbers: [99] });
    assistant.history.mockResolvedValue({ threadId: 'thread-1', messages: [
      message({ id: 'user-1', role: 'user', content: '总结交付时间', sources: [], citedNumbers: [] }),
      historyMessage
    ] });
    const { props, container } = renderDrawer();
    await waitFor(() => expect(container.querySelector('.assistant-message-content')?.textContent).toContain('5 月 8 日交付'));
    expect(assistant.options).toHaveBeenCalledWith({ caseId: 'case-1' });
    expect(assistant.history).toHaveBeenCalledWith({ scope: 'case', caseId: 'case-1' });
    expect(container.querySelector('.assistant-unverified')?.textContent).toBe('[S99 · 待核实]');
    expect(screen.getByText(ASSISTANT_DISCLAIMER)).toBeTruthy();

    const chip = screen.getByRole('button', { name: '[S1]' });
    // 引用核对卡：触发按钮外包锚点、卡片不放进 button，悬停出现，内容只读当前来源。
    expect(chip.closest('button')).toBe(chip);
    expect(chip.hasAttribute('title')).toBe(false);
    expect(chip.parentElement?.classList.contains('citation-anchor')).toBe(true);
    await userEvent.hover(chip);
    const card = await screen.findByRole('tooltip');
    expect(card.textContent).toContain('文书');
    expect(card.textContent).toContain('交付说明');
    expect(card.textContent).toContain('甲案（虚构）');
    expect(card.textContent).toContain('第 1 段');
    expect(card.textContent).toContain('材料甲：双方约定并于 5 月 8 日交付货物。');
    expect(card.textContent).toContain('本次发送来源 · 点击打开原文');
    expect(chip.getAttribute('aria-describedby')).toBe(card.id);
    await userEvent.click(chip);
    expect(props.onOpenSource).toHaveBeenCalledTimes(1);
    expect(props.onOpenSource).toHaveBeenCalledWith(source, historyMessage.id);
    expect(screen.queryByRole('tooltip')).toBeNull();
    const returnButton = await screen.findByRole('button', { name: '返回刚才的回答' });
    await userEvent.click(returnButton);
    expect(props.onReturnToAnswer).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '返回刚才的回答' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /复制回答/ }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining(ASSISTANT_DISCLAIMER));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('[S1] 文书《交付说明》'));
    (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('clipboard blocked'));
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn(() => false) });
    await userEvent.click(screen.getByRole('button', { name: /复制回答|已复制/ }));
    expect(await screen.findByText('复制失败，请手动选择回答文本复制。')).toBeTruthy();
    expect(screen.getByRole('button', { name: /复制回答/ }).textContent).not.toContain('已复制');
    expect(container.querySelector('.assistant-copy-feedback')?.textContent ?? '').not.toContain('已复制');
  });

  it('纯本地日程查询直接返回本地结果，不弹任何发送确认也不调用 DeepSeek', async () => {
    assistant.options.mockResolvedValue({ ...options, configured: false });
    const localMessage = message({ id: 'local-1', mode: 'local', content: '日程与期限：\n1. 甲案庭前会议 [S1]', citedNumbers: [1] });
    assistant.send.mockResolvedValue({ kind: 'completed', requestId: 'req-local', message: localMessage });
    const { container } = renderDrawer();
    await screen.findByText(/DeepSeek 尚未配置/);
    const textarea = screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement;
    await userEvent.type(textarea, '今天有哪些日程');
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await waitFor(() => expect(assistant.send).toHaveBeenCalledWith({
      scope: 'case', caseId: 'case-1', query: '今天有哪些日程', model: 'deepseek-flash', selectedDocumentIds: [], selectedEvidenceIds: [], requestId: expect.stringMatching(/^[0-9a-f-]{36}$/)
    }));
    expect(assistant.send.mock.calls[0][0]).not.toHaveProperty('contentHash');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(container.textContent).toContain('本地查询结果 · 未调用 AI 服务'));
    expect(container.textContent).toContain('未调用 AI，未产生费用');
    expect(textarea.value).toBe('');
  });

  it('未显式勾选案件正文也直接发送，缓冲先到的流式事件、可停止并保留输入', async () => {
    let resolveSend: ((value: unknown) => void) | undefined;
    assistant.send.mockImplementation(() => new Promise((resolve) => { resolveSend = resolve; }));
    const { container } = renderDrawer();
    await screen.findByText('当前案件 · 甲案（虚构）', { selector: 'small' });
    const textarea = screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement;
    await userEvent.type(textarea, '分析交付时间');
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));

    await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    const sentPayload = assistant.send.mock.calls[0][0] as Record<string, unknown>;
    expect(sentPayload).toMatchObject({ scope: 'case', caseId: 'case-1', query: '分析交付时间', model: 'deepseek-flash' });
    const requestId = sentPayload.requestId as string;

    const pendingButton = screen.getByRole('button', { name: /准备中/ }) as HTMLButtonElement;
    expect(pendingButton.disabled).toBe(true);

    // 主进程可能先发流式事件、后返回 started：事件先缓冲，收到 started 后一次呈现。
    act(() => {
      emitEvent({ requestId, type: 'status', stage: '正在生成…', message: '正在生成…' });
      emitEvent({ requestId, type: 'delta', text: '部分草稿 [S1]' });
    });
    await act(async () => { resolveSend?.({ kind: 'started', requestId }); });
    const stopButton = await screen.findByRole('button', { name: '停止' });
    expect((stopButton as HTMLButtonElement).disabled).toBe(false);
    expect(container.querySelector('.assistant-stream-text')?.textContent).toBe('部分草稿 [S1]');

    await userEvent.click(stopButton);
    expect(assistant.cancel).toHaveBeenCalledWith({ requestId });
    const stoppedMessage = message({ id: 'msg-stopped', status: 'stopped', content: '部分草稿 [S1]' });
    act(() => { emitEvent({ requestId, type: 'cancelled', message: stoppedMessage }); });
    await waitFor(() => expect(screen.getByText(/已停止生成，问题、模型与材料选择已保留/)).toBeTruthy());
    expect(textarea.value).toBe('分析交付时间');
    expect(container.textContent).toContain('已停止，以下为部分草稿');
    expect(assistant.send).toHaveBeenCalledTimes(1);
  });

  it('发送失败保留输入与材料勾选；取消发送预览界面已完全移除', async () => {
    assistant.send.mockRejectedValueOnce(new Error('网络连接失败'));
    renderDrawer();
    await screen.findByText('当前案件 · 甲案（虚构）', { selector: 'small' });
    await userEvent.click(screen.getByRole('button', { name: /展开上下文设置/ }));
    await userEvent.click(screen.getByText(/指定引用材料/));
    await userEvent.click(screen.getByRole('checkbox', { name: /交付说明/ }));
    const textarea = screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement;
    await userEvent.type(textarea, '比对材料');
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('网络连接失败'));
    expect(screen.getByRole('alert').textContent).toContain('当前问题、模型与材料选择已保留');
    expect(textarea.value).toBe('比对材料');
    expect((screen.getByRole('checkbox', { name: /交付说明/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('dialog', { name: '发送前确认' })).toBeNull();
    expect(document.querySelector('.assistant-preview-dialog')).toBeNull();
  });

  it('切换全工作台作用域重新读取独立历史，输入法组词回车不触发发送', async () => {
    assistant.send.mockImplementation((payload: { requestId: string }) => Promise.resolve({ kind: 'completed', requestId: payload.requestId, message: message() }));
    renderDrawer();
    await screen.findByText('当前案件 · 甲案（虚构）', { selector: 'small' });
    const textarea = screen.getByLabelText('向 AI 小助理提问');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true });
    expect(assistant.send).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '全工作台' }));
    await waitFor(() => expect(assistant.history).toHaveBeenLastCalledWith({ scope: 'workspace', caseId: null }));
    expect(screen.getByText('全工作台 · 本地全库检索')).toBeTruthy();
    await userEvent.type(textarea, '全库检索交付');
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await waitFor(() => expect(assistant.send).toHaveBeenCalledWith(expect.objectContaining({ scope: 'workspace', caseId: null })));
  });

  it('支持键盘调整抽屉宽度、一键重建本地索引并进入规则编辑', async () => {
    assistant.rebuildIndex.mockResolvedValue({ processed: 8, indexed: 8, removed: 0, skipped: 0, failed: 0, chunkCount: 12 });
    const onOpenRules = vi.fn();
    const { container } = renderDrawer({ onOpenRules });
    const handle = screen.getByRole('separator', { name: '调整 AI 小助理宽度' });
    expect(handle.getAttribute('aria-valuenow')).toBe('440');
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(handle.getAttribute('aria-valuenow')).toBe('460');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle.getAttribute('aria-valuenow')).toBe('440');
    await userEvent.click(screen.getByRole('button', { name: /展开上下文设置/ }));
    await userEvent.click(screen.getByRole('button', { name: '重建本地索引' }));
    await waitFor(() => expect(assistant.rebuildIndex).toHaveBeenCalledOnce());
    expect(container.textContent).toContain('本地索引已重建：12 个片段，失败 0 项。');
    await userEvent.click(screen.getByRole('button', { name: '查看与修改规则' }));
    expect(onOpenRules).toHaveBeenCalledOnce();
  });

  it('流式跟随：用户上滚后不再抢滚动，新 delta 只提示“生成中 · 有新内容 ↓”，点击后恢复跟随', async () => {
    let resolveSend: ((value: unknown) => void) | undefined;
    assistant.send.mockImplementation(() => new Promise((resolve) => { resolveSend = resolve; }));
    const { container } = renderDrawer();
    await screen.findByText('当前案件 · 甲案（虚构）', { selector: 'small' });
    const scroller = container.querySelector('.assistant-messages') as HTMLElement;
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 300 });
    const flushFrames = async () => {
      await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined))); });
      await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined))); });
    };
    await flushFrames();
    const textarea = screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement;
    await userEvent.type(textarea, '分析交付时间');
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(1));
    const requestId = (assistant.send.mock.calls[0][0] as { requestId: string }).requestId;
    act(() => { emitEvent({ requestId, type: 'status', stage: '正在生成…', message: '正在生成…' }); });
    await act(async () => { resolveSend?.({ kind: 'started', requestId }); });
    await screen.findByRole('button', { name: '停止' });
    await flushFrames();

    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);
    expect(scroller.getAttribute('data-following')).toBe('false');
    act(() => { emitEvent({ requestId, type: 'delta', text: '第一段新内容' }); });
    await flushFrames();
    expect(scroller.scrollTop).toBe(100);
    const jump = await screen.findByRole('button', { name: /生成中 · 有新内容 ↓/ });

    await userEvent.click(jump);
    expect(scroller.scrollTop).toBe(1000);
    expect(scroller.getAttribute('data-following')).toBe('true');
    await waitFor(() => expect(screen.queryByRole('button', { name: /生成中 · 有新内容 ↓/ })).toBeNull());
    await flushFrames();
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);
    // 重新滚到底后恢复跟随：下一次 delta 仍自动到底部。
    scroller.scrollTop = 700;
    fireEvent.scroll(scroller);
    act(() => { emitEvent({ requestId, type: 'delta', text: '第二段' }); });
    await flushFrames();
    expect(scroller.scrollTop).toBe(1000);
  });

  it('减少动效时返回原回答使用瞬时定位；流式状态只在单一 sr-only 区域播报且不播报正文', async () => {
    const historyMessage = message({ id: 'msg-history' });
    assistant.history.mockResolvedValue({ threadId: 'thread-1', messages: [historyMessage] });
    const scrollSpy = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollSpy });
    document.documentElement.classList.add('reduced-motion');
    try {
      renderDrawer();
      await screen.findByRole('button', { name: '[S1]' });
      await userEvent.click(screen.getByRole('button', { name: '[S1]' }));
      await userEvent.click(screen.getByRole('button', { name: '返回刚才的回答' }));
      await waitFor(() => expect(scrollSpy).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' }));
    } finally {
      document.documentElement.classList.remove('reduced-motion');
      delete (Element.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
    }
    cleanup();

    let resolveSend: ((value: unknown) => void) | undefined;
    assistant.send.mockImplementation(() => new Promise((resolve) => { resolveSend = resolve; }));
    assistant.history.mockResolvedValue({ threadId: null, messages: [] });
    const { container } = renderDrawer();
    await screen.findByText('当前案件 · 甲案（虚构）', { selector: 'small' });
    const textarea = screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement;
    await userEvent.type(textarea, '分析交付时间');
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(1));
    const requestId = (assistant.send.mock.calls[0][0] as { requestId: string }).requestId;
    act(() => {
      emitEvent({ requestId, type: 'status', stage: '正在检索本地来源…', message: '正在检索本地来源…' });
    });
    await act(async () => { resolveSend?.({ kind: 'started', requestId }); });
    await waitFor(() => expect(container.querySelector('.assistant-streaming')).toBeTruthy());
    expect(container.querySelector('.assistant-messages')?.hasAttribute('aria-live')).toBe(false);
    expect(container.querySelector('.assistant-streaming')?.hasAttribute('aria-live')).toBe(false);
    expect(container.querySelector('.assistant-streaming')?.getAttribute('role')).toBeNull();
    const statusRegion = container.querySelector('.assistant-messages-wrap')?.parentElement?.querySelector('.sr-only[role="status"]');
    expect(statusRegion?.textContent).toBe('正在检索本地来源…');
    const secretBody = '不应被读屏播报的完整回答正文 ABC-9988';
    act(() => { emitEvent({ requestId, type: 'complete', message: message({ id: 'msg-done', content: secretBody }) }); });
    await waitFor(() => expect(statusRegion?.textContent).toBe('AI 回答已生成。'));
    expect(statusRegion?.textContent).not.toContain(secretBody);
  });

  it('复制反馈 1.8 秒自动复位且多条回答计时互不串扰', async () => {
    assistant.history.mockResolvedValue({ threadId: 'thread-1', messages: [
      message({ id: 'msg-a', content: '回答甲 [S1]' }),
      message({ id: 'msg-b', content: '回答乙 [S1]' })
    ] });
    const { container } = renderDrawer();
    await waitFor(() => expect(container.querySelectorAll('.assistant-message-actions').length).toBe(2));
    vi.useFakeTimers();
    try {
      const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.assistant-message-actions button'));
      await act(async () => { fireEvent.click(buttons[0]); await Promise.resolve(); });
      expect(buttons[0].textContent).toContain('已复制');
      await act(async () => { vi.advanceTimersByTime(900); });
      await act(async () => { fireEvent.click(buttons[1]); await Promise.resolve(); });
      expect(buttons[1].textContent).toContain('已复制');
      await act(async () => { vi.advanceTimersByTime(900); });
      expect(buttons[0].textContent).toContain('复制回答');
      expect(buttons[1].textContent).toContain('已复制');
      await act(async () => { vi.advanceTimersByTime(900); });
      expect(buttons[1].textContent).toContain('复制回答');
    } finally {
      vi.useRealTimers();
    }
  });

  it('后台状态回调不重复：旧请求迟到结果不能覆盖新请求状态', async () => {
    const onStatusChange = vi.fn();
    let resolveFirst: ((value: unknown) => void) | undefined;
    let resolveSecond: ((value: unknown) => void) | undefined;
    assistant.send.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    assistant.send.mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
    renderDrawer({ onStatusChange });
    await screen.findByText('当前案件 · 甲案（虚构）', { selector: 'small' });
    const textarea = screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement;
    await userEvent.type(textarea, '分析交付时间');
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await waitFor(() => expect(onStatusChange).toHaveBeenCalledWith(expect.objectContaining({ phase: 'generating' })));
    const firstId = (assistant.send.mock.calls[0][0] as { requestId: string }).requestId;
    act(() => { emitEvent({ requestId: firstId, type: 'cancelled', message: message({ id: 'stop-1', status: 'stopped', content: '部分' }) }); });
    await waitFor(() => expect(onStatusChange).toHaveBeenLastCalledWith({ phase: 'stopped', requestId: firstId }));
    expect((screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement).value).toBe('分析交付时间');
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await waitFor(() => expect(assistant.send).toHaveBeenCalledTimes(2));
    const secondId = (assistant.send.mock.calls[1][0] as { requestId: string }).requestId;
    expect(secondId).not.toBe(firstId);
    await waitFor(() => expect(onStatusChange).toHaveBeenLastCalledWith({ phase: 'generating', requestId: secondId }));
    // 旧请求的迟到失败不得覆盖新请求状态。
    await act(async () => { resolveFirst?.({ kind: 'error', message: '旧请求迟到失败' }); });
    expect(onStatusChange.mock.calls.filter(([status]) => status.requestId === firstId && status.phase === 'failed')).toHaveLength(0);
    await act(async () => { resolveSecond?.({ kind: 'started', requestId: secondId }); });
    act(() => { emitEvent({ requestId: secondId, type: 'complete', message: message({ id: 'done-2', content: '新回答' }) }); });
    await waitFor(() => expect(onStatusChange).toHaveBeenLastCalledWith({ phase: 'completed', requestId: secondId }));
  });

  it('打开时立即挂载并聚焦输入框，关闭先退场再卸载；重新渲染或历史更新不重建抽屉节点', async () => {
    const { props, container, rerender } = renderDrawer({ open: false });
    expect(container.querySelector('.assistant-drawer')).toBeNull();
    rerender(<AssistantDrawer {...props} open />);
    const drawer = container.querySelector('.assistant-drawer');
    expect(drawer).toBeTruthy();
    // 首开先以关闭态挂载（data-open="false"），浏览器算出关闭态样式后再切到打开态，避免节点一出现就是终态。
    expect(drawer?.getAttribute('data-open')).toBe('false');
    await waitFor(() => expect(drawer?.getAttribute('data-open')).toBe('true'));
    // 开合动效只由 CSS 驱动，不延迟初始焦点（入场首个动画帧内聚焦）。
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('向 AI 小助理提问')));

    assistant.history.mockResolvedValue({ threadId: 'thread-1', messages: [message()] });
    rerender(<AssistantDrawer {...props} open returnTick={1} />);
    // 输入引起的状态更新与 props 变化不会替换抽屉元素。
    fireEvent.change(screen.getByLabelText('向 AI 小助理提问'), { target: { value: '继续追问' } });
    expect(container.querySelector('.assistant-drawer')).toBe(drawer);
    expect(drawer?.className).toBe('assistant-drawer');

    rerender(<AssistantDrawer {...props} open={false} />);
    // 关闭进入退场：立刻 aria-hidden 并保留节点到退场结束，不阻塞焦点归还。
    const closing = container.querySelector('.assistant-drawer');
    expect(closing).toBeTruthy();
    expect(closing?.getAttribute('data-open')).toBe('false');
    expect(closing?.getAttribute('aria-hidden')).toBe('true');
    await waitFor(() => expect(container.querySelector('.assistant-drawer')).toBeNull());
  });

  it('关闭延时正确解析 CSS 时间单位（".18s" / "180ms"），非法值才退回兜底', () => {
    expect(parseCssTimeMs('.18s')).toBe(180);
    expect(parseCssTimeMs('0.18s')).toBe(180);
    expect(parseCssTimeMs('180ms')).toBe(180);
    expect(parseCssTimeMs(' 1.5s ')).toBe(1500);
    expect(parseCssTimeMs('abc')).toBeNull();
    expect(parseCssTimeMs('0s')).toBeNull();
    expect(parseCssTimeMs('-180ms')).toBeNull();
    expect(parseCssTimeMs('180')).toBeNull();
    const source = (value: string) => ({ getPropertyValue: (name: string) => name === '--dur-assistant-close' ? value : '' });
    expect(assistantCloseDelay(source('.18s'))).toBe(180 + 17);
    expect(assistantCloseDelay(source('180ms'))).toBe(180 + 17);
    expect(assistantCloseDelay(source(''))).toBe(FALLBACK_CLOSE_MS);
    // 走真实 jsdom 计算样式路径（不是只测纯函数）：内联令牌经 getComputedStyle 读取。
    document.documentElement.style.setProperty('--dur-assistant-close', '.18s');
    try {
      expect(window.getComputedStyle(document.documentElement).getPropertyValue('--dur-assistant-close').trim()).toBe('.18s');
      expect(assistantCloseDelay()).toBe(180 + 17);
    } finally {
      document.documentElement.style.removeProperty('--dur-assistant-close');
    }
  });

  it('首次打开与关闭卸载后再次打开都先进入关闭态，再由下一帧切到打开态', async () => {
    const { props, container, rerender } = renderDrawer();
    const first = container.querySelector('.assistant-drawer');
    expect(first).toBeTruthy();
    expect(first?.getAttribute('data-open')).toBe('false');
    expect(first?.getAttribute('aria-hidden')).toBeNull();
    await waitFor(() => expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true'));

    rerender(<AssistantDrawer {...props} open={false} />);
    expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('false');
    expect(container.querySelector('.assistant-drawer')?.getAttribute('aria-hidden')).toBe('true');
    await waitFor(() => expect(container.querySelector('.assistant-drawer')).toBeNull());

    rerender(<AssistantDrawer {...props} open openTick={1} />);
    const reopened = container.querySelector('.assistant-drawer');
    expect(reopened).toBeTruthy();
    expect(reopened).not.toBe(first);
    expect(reopened?.getAttribute('data-open')).toBe('false');
    await waitFor(() => expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true'));
  });

  it('关闭后节点至少保留到 180ms 退场结束（另加一帧余量）才卸载，期间立即 aria-hidden / inert', async () => {
    const { props, container, rerender } = renderDrawer();
    await waitFor(() => expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true'));
    const drawer = container.querySelector('.assistant-drawer') as HTMLElement;
    document.documentElement.style.setProperty('--dur-assistant-close', '.18s');
    vi.useFakeTimers();
    try {
      rerender(<AssistantDrawer {...props} open={false} />);
      expect(drawer.getAttribute('data-open')).toBe('false');
      expect(drawer.getAttribute('data-closing')).toBe('true');
      expect(drawer.getAttribute('aria-hidden')).toBe('true');
      expect(drawer.inert).toBe(true);
      // 推进到 180ms（退场刚结束、尚未加一帧余量）：节点仍在，不得被提前卸载。
      act(() => { vi.advanceTimersByTime(180); });
      expect(container.querySelector('.assistant-drawer')).toBe(drawer);
      act(() => { vi.advanceTimersByTime(16); });
      expect(container.querySelector('.assistant-drawer')).toBe(drawer);
      // 197ms = 180ms + 一帧余量（ceil(1000/60)=17）：此时才移除节点。
      act(() => { vi.advanceTimersByTime(1); });
      expect(container.querySelector('.assistant-drawer')).toBeNull();
    } finally {
      vi.useRealTimers();
      document.documentElement.style.removeProperty('--dur-assistant-close');
    }
  });

  it('关闭中途再次打开会清掉旧卸载定时器：同一节点不卸载并平滑反向', async () => {
    document.documentElement.style.setProperty('--dur-assistant-close', '.18s');
    try {
      const { props, container, rerender } = renderDrawer({ open: false });
      rerender(<AssistantDrawer {...props} open />);
      await waitFor(() => expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true'));
      const drawer = container.querySelector('.assistant-drawer');
      rerender(<AssistantDrawer {...props} open={false} />);
      expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('false');
      // 退场中途（旧卸载定时器 197ms 尚未到期）立即重开。
      rerender(<AssistantDrawer {...props} open />);
      await waitFor(() => expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true'));
      // 已远超原定 197ms 的卸载时刻，旧定时器已被清理，不得卸载节点。
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      expect(container.querySelector('.assistant-drawer')).toBe(drawer);
      expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true');
    } finally {
      document.documentElement.style.removeProperty('--dur-assistant-close');
    }
  });

  it('AI 抽屉关闭按钮使用统一延迟提示且不保留原生 title', async () => {
    const { props } = renderDrawer();
    const closeButton = screen.getByRole('button', { name: '关闭 AI 小助理' });
    expect(closeButton.getAttribute('title')).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.focus(closeButton);
    expect(screen.getByRole('tooltip').textContent).toBe('关闭 AI 小助理');
    fireEvent.click(closeButton);
    expect(props.onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it.each(['media', 'class'] as const)('reduced-motion(%s) 下打开/关闭仍然即时且不延迟焦点', async (mode) => {
    const originalMatchMedia = window.matchMedia;
    try {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn().mockReturnValue({ matches: mode === 'media', addEventListener: vi.fn(), removeEventListener: vi.fn() })
      });
      if (mode === 'class') document.documentElement.classList.add('reduced-motion');
      const { props, container, rerender } = renderDrawer({ open: false });
      rerender(<AssistantDrawer {...props} open />);
      expect(container.querySelector('.assistant-drawer')).toBeTruthy();
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('向 AI 小助理提问')));
      rerender(<AssistantDrawer {...props} open={false} />);
      expect(container.querySelector('.assistant-drawer')).toBeNull();
    } finally {
      document.documentElement.classList.remove('reduced-motion');
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: originalMatchMedia });
    }
  });
});