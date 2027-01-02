// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASSISTANT_DISCLAIMER,
  type AssistantMessageView,
  type AssistantOptions
} from '../../shared/assistant';
import { AssistantDrawer } from './assistant-drawer';
import { pickSelectOption } from '../test-utils/custom-select';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
const PNG_BASE64 = btoa(String.fromCharCode(...PNG_BYTES));
const SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');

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
    sources: [],
    citedNumbers: [],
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
let previewCounter = 0;

function fileOf(bytes: Uint8Array, name: string, type: string): File {
  const file = new File([bytes], name, { type });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    });
  }
  return file;
}

beforeEach(() => {
  vi.clearAllMocks();
  previewCounter = 0;
  assistant.options.mockResolvedValue(options);
  assistant.history.mockResolvedValue({ threadId: null, messages: [] });
  assistant.cancel.mockResolvedValue(undefined);
  assistant.onEvent.mockReturnValue(() => undefined);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { assistant } });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => `blob:pending-${++previewCounter}`) });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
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

async function waitForDrawerReady() {
  await screen.findByText('当前案件 · 甲案（虚构）', { selector: 'small' });
  await waitFor(() => expect(screen.getByLabelText('向 AI 小助理提问')).toBeTruthy());
}

function fileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement | null;
  if (!input) throw new Error('未找到图片文件输入框');
  return input;
}

async function chooseFiles(container: HTMLElement, files: File[]) {
  const input = fileInput(container);
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  fireEvent.change(input);
}

describe('AI 小助理升级：上下文摘要、草稿作用域与图片附件', () => {
  it('上下文栏改为玻璃分段 + 折叠摘要；摘要展示厂商/模型/材料数并可展开次级操作，缺案件时明确提示全工作台', async () => {
    const { container, rerender, props } = renderDrawer();
    await waitForDrawerReady();
    const group = screen.getByRole('group', { name: '检索范围' });
    const caseButton = screen.getByRole('button', { name: '当前案件' });
    const workspaceButton = screen.getByRole('button', { name: '全工作台' });
    expect(group.contains(caseButton)).toBe(true);
    expect(caseButton.getAttribute('aria-pressed')).toBe('true');
    expect(workspaceButton.getAttribute('aria-pressed')).toBe('false');

    const summary = screen.getByRole('button', { name: /^展开上下文设置：DeepSeek · DeepSeek Flash（快速） · 未指定材料$/ });
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    const panel = container.querySelector('#assistant-context-panel') as HTMLElement;
    expect(panel.hidden).toBe(true);
    expect(panel.contains(screen.getByLabelText('小助理模型'))).toBe(true);

    await userEvent.click(summary);
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(summary.getAttribute('aria-label')).toMatch(/^收起上下文设置：/);
    expect(panel.hidden).toBe(false);
    await userEvent.click(screen.getByText(/指定引用材料/));
    await userEvent.click(screen.getByRole('checkbox', { name: /交付说明/ }));
    expect(screen.getByRole('button', { name: /已选 1 项材料/ })).toBeTruthy();

    await userEvent.click(workspaceButton);
    await waitFor(() => expect(assistant.history).toHaveBeenLastCalledWith({ scope: 'workspace', caseId: null }));
    expect(screen.getByText('全工作台 · 本地全库检索', { selector: 'small' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /全工作台检索$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: '全工作台' }).getAttribute('aria-pressed')).toBe('true');

    // 没有当前案件时“当前案件”不可选并常显提示。
    rerender(<AssistantDrawer {...props} currentCase={null} />);
    await waitFor(() => expect(screen.getByText('当前未打开案件，检索范围为全工作台。')).toBeTruthy());
    expect(screen.getByRole('button', { name: '当前案件' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: /全工作台检索$/ })).toBeTruthy();
  });

  it('草稿按案件/全工作台隔离：切换案件或范围不带走文字与待发图片，回到原作用域恢复，重开仍保留', async () => {
    const { container, props, rerender } = renderDrawer();
    await waitForDrawerReady();
    const textarea = screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement;
    await userEvent.type(textarea, '甲案待问问题');
    await chooseFiles(container, [fileOf(PNG_BYTES, '甲案票据.png', 'image/png')]);
    await waitFor(() => expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1));

    rerender(<AssistantDrawer {...props} currentCase={{ id: 'case-2', caseName: '乙案（虚构）' }} />);
    await waitFor(() => expect(assistant.options).toHaveBeenLastCalledWith({ caseId: 'case-2' }));
    expect((screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement).value).toBe('');
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(0);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('向 AI 小助理提问'), '乙案待问问题');
    await userEvent.click(screen.getByRole('button', { name: '全工作台' }));
    await waitFor(() => expect(screen.getByText('全工作台 · 本地全库检索', { selector: 'small' })).toBeTruthy());
    expect((screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement).value).toBe('');

    // 回到甲案：文字与图片草稿都恢复，期间未提前释放 object URL。
    await userEvent.click(screen.getByRole('button', { name: '当前案件' }));
    await waitFor(() => expect(assistant.history).toHaveBeenLastCalledWith({ scope: 'case', caseId: 'case-2' }));
    rerender(<AssistantDrawer {...props} currentCase={{ id: 'case-1', caseName: '甲案（虚构）' }} />);
    await waitFor(() => expect((screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement).value).toBe('甲案待问问题'));
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1);
    expect(screen.getByAltText('待发图片 1 预览')).toBeTruthy();

    // 关闭退场后再开：草稿仍在。
    rerender(<AssistantDrawer {...props} open={false} currentCase={{ id: 'case-1', caseName: '甲案（虚构）' }} />);
    await waitFor(() => expect(container.querySelector('.assistant-drawer')).toBeNull());
    rerender(<AssistantDrawer {...props} open currentCase={{ id: 'case-1', caseName: '甲案（虚构）' }} />);
    await waitFor(() => expect((screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement).value).toBe('甲案待问问题'));
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1);
  });

  it('图片入口支持选择、拖放与粘贴，显示真实缩略图/大小/待发送，逐条拒绝并说明原因，移除时释放 object URL', async () => {
    const { container } = renderDrawer();
    await waitForDrawerReady();
    expect(screen.getByRole('button', { name: /图片/ })).toBeTruthy();

    await chooseFiles(container, [
      fileOf(PNG_BYTES, '票据.png', 'image/png'),
      fileOf(SVG_BYTES, '图标.svg', 'image/svg+xml')
    ]);
    await waitFor(() => expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1));
    expect(screen.getByAltText('待发图片 1 预览').getAttribute('src')).toBe('blob:pending-1');
    expect(container.querySelector('.assistant-attachment')?.textContent).toContain('待发送');
    expect(screen.getByText(/最多 6 张 · 单张 ≤ 8 MB · 合计 ≤ 24 MB · 已添加 1 张/)).toBeTruthy();
    const rejectBox = container.querySelector('.assistant-attachment-rejections') as HTMLElement;
    expect(rejectBox.getAttribute('role')).toBe('alert');
    expect(rejectBox.textContent).toContain('以下 1 项未添加');
    expect(rejectBox.textContent).toContain('图标.svg');
    expect(rejectBox.textContent).toContain('不支持 SVG');
    await userEvent.click(screen.getByRole('button', { name: '知道了' }));
    expect(container.querySelector('.assistant-attachment-rejections')).toBeNull();

    // 拖放：进入时显示示意叠卡，松开后添加真实缩略图。
    const footer = container.querySelector('footer.assistant-composer') as HTMLElement;
    const dropFile = fileOf(JPEG_BYTES, '拖入合同.jpg', 'image/jpeg');
    const dataTransfer = { types: ['Files'], files: [dropFile], items: [], dropEffect: 'none' };
    fireEvent.dragEnter(footer, { dataTransfer });
    expect(container.querySelector('.assistant-drop-overlay')?.textContent).toContain('松开以添加图片');
    expect(screen.getByText(/松开以添加图片/)).toBeTruthy();
    fireEvent.dragOver(footer, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('copy');
    fireEvent.drop(footer, { dataTransfer });
    await waitFor(() => expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(2));
    expect(container.querySelector('.assistant-drop-overlay')).toBeNull();
    expect(screen.getByAltText('待发图片 2 预览')).toBeTruthy();

    // 粘贴：只提取图片文件。
    const textarea = screen.getByLabelText('向 AI 小助理提问');
    const pasted = fileOf(PNG_BYTES, '粘贴截图.png', 'image/png');
    fireEvent.paste(textarea, { clipboardData: { files: [pasted], items: [] } });
    await waitFor(() => expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(3));

    // 移除第二张（拖入的 JPEG）时释放它的预览 URL。
    await userEvent.click(screen.getByRole('button', { name: '移除图片 2：拖入合同.jpg' }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pending-2');
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(2);
  });

  it('有图片时点击发送只打开外发确认（Portal 模态，写明厂商/张数/大小/隐私边界），取消或 Esc 不发送且保留草稿', async () => {
    const { container, props } = renderDrawer();
    await waitForDrawerReady();
    await chooseFiles(container, [fileOf(PNG_BYTES, '票据.png', 'image/png')]);
    await waitFor(() => expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1));
    const textarea = screen.getByLabelText('向 AI 小助理提问');
    await userEvent.type(textarea, '请识别票据日期');

    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    const dialog = await screen.findByRole('dialog', { name: '发送前确认' });
    expect(assistant.send).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain('即将向 DeepSeek 发送 1 张图片');
    expect(dialog.textContent).toContain('不会保存到案件证据、备份、数据库或日志中');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('取消'));

    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog', { name: '发送前确认' })).toBeNull();
    expect(assistant.send).not.toHaveBeenCalled();
    expect((textarea as HTMLTextAreaElement).value).toBe('请识别票据日期');
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1);

    // Esc 先关闭确认框，不触发抽屉关闭。
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await screen.findByRole('dialog', { name: '发送前确认' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '发送前确认' })).toBeNull());
    expect(props.onClose).not.toHaveBeenCalled();
    expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true');

    // 内部下拉/菜单存在时 Esc 不由抽屉消费。
    const popover = document.createElement('div');
    popover.className = 'custom-select-popover';
    document.body.appendChild(popover);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onClose).not.toHaveBeenCalled();
    popover.remove();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('模型未核实支持图片时保留图片、显示常显警告并禁用发送；切回支持模型后恢复可发送', async () => {
    const { container } = renderDrawer();
    await waitForDrawerReady();
    await userEvent.click(screen.getByRole('button', { name: /展开上下文设置/ }));
    await pickSelectOption(screen.getByLabelText('小助理模型'), 'DeepSeek V4 Pro（深度）');
    await chooseFiles(container, [fileOf(PNG_BYTES, '票据.png', 'image/png')]);
    await waitFor(() => expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1));
    await userEvent.type(screen.getByLabelText('向 AI 小助理提问'), '请识别');

    const warning = container.querySelector('.assistant-config-warning') as HTMLElement;
    expect(warning.textContent).toContain('当前模型 DeepSeek V4 Pro（深度） 未核实支持图片输入，请切换支持图片的模型后再发送；已添加的图片会保留。');
    const send = screen.getByRole('button', { name: /发送/ }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(screen.getByLabelText('向 AI 小助理提问'), { key: 'Enter' });
    expect(screen.queryByRole('dialog', { name: '发送前确认' })).toBeNull();
    expect(assistant.send).not.toHaveBeenCalled();

    await pickSelectOption(screen.getByLabelText('小助理模型'), 'DeepSeek Flash（快速）');
    expect(container.querySelector('.assistant-config-warning')).toBeNull();
    await waitFor(() => expect((screen.getByRole('button', { name: /发送/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1);
  });

  it('确认发送失败保留问题与图片并可重试；成功后发送载荷仅含 mediaType/dataBase64，清空输入并释放 object URL', async () => {
    assistant.send.mockRejectedValueOnce(new Error('网络连接失败'));
    const { container } = renderDrawer();
    await waitForDrawerReady();
    await chooseFiles(container, [fileOf(PNG_BYTES, '票据.png', 'image/png')]);
    await waitFor(() => expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1));
    const textarea = screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement;
    await userEvent.type(textarea, '请识别票据日期');

    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    await userEvent.click(await screen.findByRole('button', { name: '确认发送' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('网络连接失败'));
    expect(screen.getByRole('alert').textContent).toContain('当前问题、模型与材料选择已保留');
    expect(textarea.value).toBe('请识别票据日期');
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    expect(assistant.send).toHaveBeenCalledTimes(1);
    const firstPayload = assistant.send.mock.calls[0][0] as { images: Array<Record<string, unknown>> };
    expect(firstPayload.images).toEqual([{ mediaType: 'image/png', dataBase64: PNG_BASE64 }]);

    assistant.send.mockImplementationOnce(async (payload: { requestId: string }) => ({
      kind: 'completed',
      requestId: payload.requestId,
      message: message({ id: 'done-img', content: '已查看图片中的日期。' })
    }));
    await userEvent.click(screen.getByRole('button', { name: /发送/ }));
    expect(await screen.findByRole('dialog', { name: '发送前确认' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '确认发送' }));
    await waitFor(() => expect(screen.getByText('已查看图片中的日期。')).toBeTruthy());
    expect(textarea.value).toBe('');
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pending-1');
    expect(container.textContent).toContain('本次附 1 张图片');
    expect(assistant.send).toHaveBeenCalledTimes(2);
  });

  it('历史消息只显示“本次附 N 张图片”计数，不渲染原图也不能重新发送', async () => {
    assistant.history.mockResolvedValue({
      threadId: 'thread-1',
      messages: [
        message({ id: 'user-hist', role: 'user', content: '上次发了一张票据', imageCount: 2, sources: [] }),
        message({ id: 'assistant-hist', content: '已记录。' })
      ]
    });
    const { container } = renderDrawer();
    await waitFor(() => expect(container.textContent).toContain('上次发了一张票据'));
    expect(container.textContent).toContain('本次附 2 张图片');
    expect(container.querySelectorAll('.assistant-attachment')).toHaveLength(0);
    expect(container.querySelectorAll('.assistant-message img')).toHaveLength(0);
    expect((screen.getByLabelText('向 AI 小助理提问') as HTMLTextAreaElement).value).toBe('');
    expect(assistant.send).not.toHaveBeenCalled();
  });

  it('开合可随时打断：关闭退场未结束再次打开不卸载节点、不跳回起点，且按打开意图聚焦输入框或定位回答', async () => {
    const { container, props, rerender } = renderDrawer({ open: false });
    rerender(<AssistantDrawer {...props} open />);
    const drawer = container.querySelector('.assistant-drawer');
    // 首开先以关闭态挂载，下一帧再切到打开态，保证过渡有真实起点。
    expect(drawer?.getAttribute('data-open')).toBe('false');
    await waitFor(() => expect(drawer?.getAttribute('data-open')).toBe('true'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('向 AI 小助理提问')));

    rerender(<AssistantDrawer {...props} open={false} />);
    expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('false');
    expect(container.querySelector('.assistant-drawer')?.getAttribute('data-closing')).toBe('true');
    // 退场中途立即重开：仍为同一节点，撤销卸载定时器，从当前进度反向。
    rerender(<AssistantDrawer {...props} open />);
    expect(container.querySelector('.assistant-drawer')).toBe(drawer);
    await waitFor(() => expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 260)); });
    expect(container.querySelector('.assistant-drawer')).toBe(drawer);

    // answer 打开意图不抢输入框焦点。
    rerender(<AssistantDrawer {...props} open={false} />);
    await waitFor(() => expect(container.querySelector('.assistant-drawer')).toBeNull());
    rerender(<AssistantDrawer {...props} open openTick={1} openFocus="answer" />);
    await waitFor(() => expect(container.querySelector('.assistant-drawer')).toBeTruthy());
    await waitFor(() => expect(container.querySelector('.assistant-drawer')?.getAttribute('data-open')).toBe('true'));
    expect(document.activeElement).not.toBe(screen.getByLabelText('向 AI 小助理提问'));
  });
});
