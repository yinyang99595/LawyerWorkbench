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
    await userEvent.click(chip);
    expect(props.onOpenSource).toHaveBeenCalledWith(source, historyMessage.id);
    const returnButton = await screen.findByRole('button', { name: '返回刚才的回答' });
    await userEvent.click(returnButton);
    expect(props.onReturnToAnswer).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '返回刚才的回答' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /复制回答/ }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining(ASSISTANT_DISCLAIMER));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('[S1] 文书《交付说明》'));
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
    await waitFor(() => expect(container.textContent).toContain('本地查询结果 · 未调用 DeepSeek'));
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
    await userEvent.click(screen.getByRole('button', { name: '重建本地索引' }));
    await waitFor(() => expect(assistant.rebuildIndex).toHaveBeenCalledOnce());
    expect(container.textContent).toContain('本地索引已重建：12 个片段，失败 0 项。');
    await userEvent.click(screen.getByRole('button', { name: '查看与修改规则' }));
    expect(onOpenRules).toHaveBeenCalledOnce();
  });
});