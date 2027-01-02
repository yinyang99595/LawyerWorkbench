// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CaseSummaryDraft, SummaryOptions, SummaryPreview, SummarySelectionInput } from '../../shared/ai';
import { CaseSummaryDialog } from './case-summary-dialog';

const caseId = 'c1e0f6b2-4fd1-4a20-8f6c-000000000077';
const docA = 'a1000000-0000-4000-8000-000000000301';
const docB = 'b1000000-0000-4000-8000-000000000302';
const evidenceId = 'e1000000-0000-4000-8000-000000000303';

const options: SummaryOptions = {
  caseId,
  caseName: '分歧案件（虚构）',
  fields: [
    { key: 'caseName', label: '案件名称', value: '分歧案件（虚构）', selectable: true, defaultSelected: true },
    { key: 'description', label: '案件描述', value: '材料对交付和签收日期记载不一致。', selectable: true, defaultSelected: true },
    { key: 'notes', label: '案件备注（内部，默认不发送）', value: '内部备注-不发送-9988', selectable: true, defaultSelected: false }
  ],
  documents: [
    { id: docA, title: '交付说明', documentType: '书证', documentDate: '2026-05-08', readable: true },
    { id: docB, title: '签收记录', documentType: '书证', documentDate: '2026-05-10', readable: true }
  ],
  evidence: [{ id: evidenceId, title: '转账回单', evidenceType: '书证', source: '虚构银行', obtainedDate: '2026-05-10', description: '记录一笔转账。' }],
  configured: true,
  provider: 'deepseek',
  providerLabel: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com',
  defaultModel: 'deepseek-flash',
  models: [{ value: 'deepseek-flash', label: 'deepseek-flash（快速，推荐）' }, { value: 'deepseek-v4-pro', label: 'deepseek-v4-pro（更强，较慢）' }]
};

const previewResult: SummaryPreview = {
  provider: 'deepseek', providerLabel: 'DeepSeek 官方 API', baseUrl: 'https://api.deepseek.com', endpoint: 'https://api.deepseek.com/chat/completions',
  model: 'deepseek-flash', systemPrompt: '只依据来源生成 JSON。', userPrompt: '【来源 1】案件字段：案件名称\n案件名称：分歧案件（虚构）\n【来源 2】文书：文书《交付说明》\n材料甲：5 月 8 日交付\n【来源 3】文书：文书《签收记录》\n材料乙：5 月 10 日签收',
  sources: [
    { number: 1, key: 'field:caseName', kind: 'field', targetId: 'caseName', field: 'caseName', label: '案件名称', preview: '分歧案件（虚构）' },
    { number: 2, key: `document:${docA}`, kind: 'document', targetId: docA, label: '文书《交付说明》', preview: '材料甲：5 月 8 日交付' },
    { number: 3, key: `document:${docB}`, kind: 'document', targetId: docB, label: '文书《签收记录》', preview: '材料乙：5 月 10 日签收' }
  ],
  contentHash: 'a'.repeat(64)
};

const draftResult: CaseSummaryDraft = {
  caseId, model: 'deepseek-flash', generatedAt: '2026-12-27T08:00:00.000Z',
  knownFacts: [{ text: '材料甲记载 5 月 8 日交付。', citations: [previewResult.sources[1]], needsVerification: false }],
  conflicts: [{
    topic: '交付与签收日期', needsVerification: false,
    positions: [
      { text: '5 月 8 日交付', citations: [previewResult.sources[1]], needsVerification: false },
      { text: '5 月 10 日签收', citations: [previewResult.sources[2]], needsVerification: false }
    ]
  }],
  keyDates: [
    { date: '2026-05-08', text: '交付日期', citations: [previewResult.sources[1]], needsVerification: false },
    { date: '2026-05-10', text: '签收日期', citations: [previewResult.sources[2]], needsVerification: false }
  ],
  unverified: [{ text: '付款凭证未交代。', citations: [], needsVerification: true, note: '材料未交代，待核实。' }],
  legalBasis: ['可结合合同条款审查交付与签收效果，需人工核实。'],
  sources: previewResult.sources,
  disclaimer: 'AI 生成内容 / 草稿，需要人工审核'
};

const ai = { summaryOptions: vi.fn(), prepareSummary: vi.fn(), generateSummary: vi.fn(), cancelSummary: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  ai.summaryOptions.mockResolvedValue(options);
  ai.prepareSummary.mockImplementation(async (input: SummarySelectionInput) => {
    const hashSource = JSON.stringify({ model: input.model, fields: input.fields, documentIds: input.documentIds, evidenceIds: input.evidenceIds });
    let index = 0;
    const hash = Array.from({ length: 64 }, () => ((hashSource.charCodeAt(index++ % hashSource.length) + index) % 16).toString(16)).join('');
    return { preview: { ...previewResult, model: input.model, contentHash: hash, userPrompt: `${input.model}｜${input.documentIds.includes(docB) ? '包含签收记录（5 月 10 日签收）' : '仅交付说明（5 月 8 日交付）'}` } };
  });
  ai.generateSummary.mockResolvedValue({ ok: true, result: draftResult });
  ai.cancelSummary.mockResolvedValue(undefined);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { ai } });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(cleanup);

it('shows receiver, model and complete content; cancelling sends zero requests; changing material or model requires a fresh preview confirmation', async () => {
  const onClose = vi.fn(); const onOpenSource = vi.fn(); const onResultAvailability = vi.fn();
  render(<CaseSummaryDialog caseId={caseId} open onClose={onClose} onOpenSource={onOpenSource} onResultAvailability={onResultAvailability} />);
  await waitFor(() => expect(screen.getByLabelText('完整发送内容')).toBeTruthy());
  const sendContent = screen.getByLabelText('完整发送内容');
  expect(sendContent.textContent).toContain('deepseek-flash');
  expect(sendContent.textContent).toContain('5 月 8 日交付');
  expect(sendContent.textContent).not.toContain('内部备注-不发送-9988');
  expect(screen.getByText('DeepSeek 官方 API')).toBeTruthy();
  expect(screen.getByText('https://api.deepseek.com/chat/completions')).toBeTruthy();

  const confirm = screen.getByRole('checkbox', { name: /我已核对接收方/ });
  fireEvent.click(confirm); fireEvent.click(confirm); // 确认后又取消勾选
  const sendButton = screen.getByRole('button', { name: '确认并发送' }) as HTMLButtonElement;
  expect(sendButton.disabled).toBe(true);
  fireEvent.click(sendButton);
  expect(ai.generateSummary).not.toHaveBeenCalled();

  fireEvent.click(confirm);
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(ai.generateSummary).not.toHaveBeenCalled(); // 取消则零发送请求。

  fireEvent.click(confirm);
  // 勾选第二份文书后，预览重新生成，必须重新确认。
  await userEvent.click(screen.getByText('签收记录').closest('label')!);
  await waitFor(() => expect(screen.getByLabelText('完整发送内容').textContent).toContain('包含签收记录'));
  expect((screen.getByRole('checkbox', { name: /我已核对接收方/ }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('checkbox', { name: /我已核对接收方/ }));

  // 改变模型同样会重建预览并取消确认。
  await userEvent.click(screen.getByRole('combobox', { name: '摘要模型' }));
  await userEvent.click(screen.getByRole('option', { name: /deepseek-v4-pro/ }));
  await waitFor(() => expect(screen.getByLabelText('完整发送内容').textContent).toContain('deepseek-v4-pro'));
  expect((screen.getByRole('checkbox', { name: /我已核对接收方/ }) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole('button', { name: '确认并发送' }) as HTMLButtonElement).disabled).toBe(true);
});

it('guards duplicate clicks to one request, supports stop, and renders citations that return to sent sources only', async () => {
  const onClose = vi.fn(); const onOpenSource = vi.fn(); const onResultAvailability = vi.fn();
  let resolveGenerate: ((value: { ok: true; result: CaseSummaryDraft }) => void) | undefined;
  ai.generateSummary.mockImplementation(() => new Promise((resolve) => { resolveGenerate = resolve; }));
  render(<CaseSummaryDialog caseId={caseId} open onClose={onClose} onOpenSource={onOpenSource} onResultAvailability={onResultAvailability} />);
  await waitFor(() => expect(screen.getByLabelText('完整发送内容')).toBeTruthy());
  fireEvent.click(screen.getByRole('checkbox', { name: /我已核对接收方/ }));
  const send = screen.getByRole('button', { name: '确认并发送' });
  fireEvent.click(send); fireEvent.click(send); fireEvent.click(send);
  await waitFor(() => expect(ai.generateSummary).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('button', { name: '停止生成' })).toBeTruthy();
  expect(ai.cancelSummary).not.toHaveBeenCalled(); // 双击误触切换后的停止按钮不能取消请求。
  await new Promise((resolve) => setTimeout(resolve, 500));
  await userEvent.click(screen.getByRole('button', { name: '停止生成' }));
  await waitFor(() => expect(ai.cancelSummary).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f-]{36}$/)));
  resolveGenerate?.({ ok: true, result: draftResult });
  await waitFor(() => expect(screen.getByText('AI 生成内容 / 草稿，需要人工审核')).toBeTruthy());
  expect(onResultAvailability).toHaveBeenLastCalledWith(true);
  expect(screen.getByText('材料分歧（并列核对，不合并）')).toBeTruthy();
  expect(screen.getByText('5 月 8 日交付')).toBeTruthy(); expect(screen.getByText('5 月 10 日签收')).toBeTruthy();
  expect(screen.getByText('法律依据（非案件材料来源）')).toBeTruthy();
  expect(screen.getAllByText('待核实').length).toBeGreaterThan(0);

  const conflictCard = screen.getByText('交付与签收日期').closest('article')!;
  const sourceButtons = within(conflictCard).getAllByRole('button');
  expect(sourceButtons.map((button) => button.textContent)).toEqual(['来源 2 · 文书《交付说明》', '来源 3 · 文书《签收记录》']);
  await userEvent.hover(sourceButtons[0]);
  const card = await screen.findByRole('tooltip');
  expect(card.textContent).toContain('文书');
  expect(card.textContent).toContain('交付说明');
  expect(card.textContent).not.toContain('文书文书');
  expect(card.textContent).toContain('分歧案件（虚构）');
  expect(card.textContent).toContain('材料甲：5 月 8 日交付');
  expect(card.textContent).toContain('本次发送来源 · 点击打开原文');
  expect(sourceButtons[0].getAttribute('aria-describedby')).toBe(card.id);
  await userEvent.click(sourceButtons[0]);
  expect(onOpenSource).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('tooltip')).toBeNull();
  await userEvent.click(sourceButtons[1]);
  expect(onOpenSource).toHaveBeenNthCalledWith(1, expect.objectContaining({ number: 2, kind: 'document', targetId: docA }));
  expect(onOpenSource).toHaveBeenNthCalledWith(2, expect.objectContaining({ number: 3, kind: 'document', targetId: docB }));
  expect(screen.queryByRole('button', { name: /来源 99/ })).toBeNull();
});

it('主要动作固定在底部动作栏，完成计数来自真实 result，结果区仅保留单一简洁状态播报并可跳转结果标题', async () => {
  let resolveGenerate: ((value: { ok: true; result: CaseSummaryDraft }) => void) | undefined;
  ai.generateSummary.mockImplementation(() => new Promise((resolve) => { resolveGenerate = resolve; }));
  const { container } = render(<CaseSummaryDialog caseId={caseId} open onClose={vi.fn()} onOpenSource={vi.fn()} onResultAvailability={vi.fn()} />);
  await waitFor(() => expect(screen.getByLabelText('完整发送内容')).toBeTruthy());
  const body = container.querySelector('.summary-dialog-body') as HTMLElement;
  const footer = container.querySelector('.summary-dialog-footer') as HTMLElement;
  expect(footer).toBeTruthy();
  expect(within(footer).getByRole('button', { name: '确认并发送' })).toBeTruthy();
  expect(within(footer).getByRole('button', { name: '取消' })).toBeTruthy();
  expect(within(body).queryByRole('button', { name: '确认并发送' })).toBeNull();
  expect(within(body).queryByRole('button', { name: '取消' })).toBeNull();

  fireEvent.click(screen.getByRole('checkbox', { name: /我已核对接收方/ }));
  fireEvent.click(within(footer).getByRole('button', { name: '确认并发送' }));
  await waitFor(() => expect(within(footer).getByRole('button', { name: '停止生成' })).toBeTruthy());
  expect(within(body).queryByRole('button', { name: '停止生成' })).toBeNull();
  await act(async () => { resolveGenerate?.({ ok: true, result: draftResult }); });

  await waitFor(() => expect(screen.getByText('已知事实 1 项，关键日期 2 项，待核实 1 项，材料分歧 1 项。')).toBeTruthy());
  const resultSection = container.querySelector('.summary-result') as HTMLElement;
  expect(resultSection.hasAttribute('aria-live')).toBe(false);
  const statusRegions = within(screen.getByRole('dialog', { name: '生成案件摘要' })).getAllByRole('status');
  expect(statusRegions).toHaveLength(1);
  expect(statusRegions[0].textContent).toBe('摘要已生成：已知事实 1 项，关键日期 2 项，待核实 1 项，材料分歧 1 项。');

  const scrollSpy = vi.fn();
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollSpy });
  try {
    fireEvent.click(within(footer).getByRole('button', { name: '查看结果' }));
    const heading = screen.getByRole('heading', { name: '摘要结果' });
    expect(document.activeElement).toBe(heading);
    expect(scrollSpy).toHaveBeenLastCalledWith({ block: 'start', behavior: 'smooth' });
    document.documentElement.classList.add('reduced-motion');
    fireEvent.click(within(footer).getByRole('button', { name: '查看结果' }));
    expect(scrollSpy).toHaveBeenLastCalledWith({ block: 'start', behavior: 'auto' });
  } finally {
    document.documentElement.classList.remove('reduced-motion');
    delete (Element.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
  }
});

it('摘要复制反馈自动复位，复制失败保留错误且不回成功态', async () => {
  const { container } = render(<CaseSummaryDialog caseId={caseId} open onClose={vi.fn()} onOpenSource={vi.fn()} onResultAvailability={vi.fn()} />);
  await waitFor(() => expect(screen.getByLabelText('完整发送内容')).toBeTruthy());
  fireEvent.click(screen.getByRole('checkbox', { name: /我已核对接收方/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认并发送' }));
  await screen.findByText('已知事实 1 项，关键日期 2 项，待核实 1 项，材料分歧 1 项。');
  const copyButton = () => screen.getByRole('button', { name: /复制摘要|已复制/ });
  vi.useFakeTimers();
  try {
    await act(async () => { fireEvent.click(copyButton()); await Promise.resolve(); });
    expect(copyButton().textContent).toContain('已复制');
    await act(async () => { vi.advanceTimersByTime(1800); });
    expect(copyButton().textContent).toContain('复制摘要');
  } finally {
    vi.useRealTimers();
  }

  (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('clipboard blocked'));
  Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn(() => false) });
  fireEvent.click(copyButton());
  await waitFor(() => expect(screen.getByText('复制失败，请手动选择摘要文本复制。')).toBeTruthy());
  expect(copyButton().textContent).toContain('复制摘要');
  expect(container.querySelector('.summary-result')?.textContent).not.toContain('已复制');
});

it('摘要弹窗焦点捕获、关闭返还焦点并保留原滚动位置；生成中 Escape 只触发一次停止与关闭', async () => {
  const openSource = vi.fn();
  function Harness() {
    const [open, setOpen] = React.useState(false);
    return <>
      <button type="button" onClick={() => setOpen(true)}>打开摘要</button>
      <CaseSummaryDialog caseId={caseId} open={open} onClose={() => setOpen(false)} onOpenSource={openSource} onResultAvailability={vi.fn()} />
    </>;
  }
  const { container } = render(<Harness />);
  const trigger = screen.getByRole('button', { name: '打开摘要' });
  await userEvent.click(trigger);
  await waitFor(() => expect(screen.getByLabelText('完整发送内容')).toBeTruthy());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '关闭案件摘要' })));
  const body = container.querySelector('.summary-dialog-body') as HTMLElement;
  body.scrollTop = 120;
  fireEvent.scroll(body);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '生成案件摘要' })).toBeNull());
  expect(document.activeElement).toBe(trigger);

  await userEvent.click(trigger);
  await waitFor(() => expect(screen.getByLabelText('完整发送内容')).toBeTruthy());
  await waitFor(() => expect((container.querySelector('.summary-dialog-body') as HTMLElement).scrollTop).toBe(120));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '生成案件摘要' })).toBeNull());

  const onClose = vi.fn();
  ai.generateSummary.mockImplementation(() => new Promise(() => undefined));
  render(<CaseSummaryDialog caseId={caseId} open onClose={onClose} onOpenSource={openSource} onResultAvailability={vi.fn()} />);
  await waitFor(() => expect(screen.getAllByLabelText('完整发送内容').length).toBeGreaterThan(0));
  const dialogs = screen.getAllByRole('dialog', { name: '生成案件摘要' });
  const dialog = dialogs[dialogs.length - 1];
  const confirm = within(dialog).getByRole('checkbox', { name: /我已核对接收方/ });
  fireEvent.click(confirm);
  fireEvent.click(within(dialog).getByRole('button', { name: '确认并发送' }));
  await within(dialog).findByRole('button', { name: '停止生成' });
  await new Promise((resolve) => setTimeout(resolve, 500));
  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(ai.cancelSummary).toHaveBeenCalledTimes(1));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('重开弹窗保留已选字段/材料/模型、已有结果和滚动位置；刷新材料与重建预览期间不卸载内容也不覆盖滚动位置', async () => {
  const openSource = vi.fn();
  let resolveRefresh: ((value: SummaryOptions) => void) | undefined;
  ai.summaryOptions.mockResolvedValueOnce(options).mockImplementationOnce(() => new Promise<SummaryOptions>((resolve) => { resolveRefresh = resolve; }));
  function Harness() {
    const [open, setOpen] = React.useState(false);
    return <>
      <button type="button" onClick={() => setOpen(true)}>打开摘要</button>
      <CaseSummaryDialog caseId={caseId} open={open} onClose={() => setOpen(false)} onOpenSource={openSource} onResultAvailability={vi.fn()} />
    </>;
  }
  const { container } = render(<Harness />);
  const trigger = screen.getByRole('button', { name: '打开摘要' });
  await userEvent.click(trigger);
  await waitFor(() => expect(screen.getByLabelText('完整发送内容')).toBeTruthy());
  await userEvent.click(screen.getByText('签收记录').closest('label')!);
  await userEvent.click(screen.getByRole('combobox', { name: '摘要模型' }));
  await userEvent.click(screen.getByRole('option', { name: /deepseek-v4-pro/ }));
  await waitFor(() => expect(screen.getByLabelText('完整发送内容').textContent).toContain('deepseek-v4-pro｜包含签收记录'));
  fireEvent.click(screen.getByRole('checkbox', { name: /我已核对接收方/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认并发送' }));
  await waitFor(() => expect(ai.generateSummary).toHaveBeenCalledTimes(1), { timeout: 3000 });
  await screen.findByText('已知事实 1 项，关键日期 2 项，待核实 1 项，材料分歧 1 项。', {}, { timeout: 3000 });
  const firstBody = container.querySelector('.summary-dialog-body') as HTMLElement;
  firstBody.scrollTop = 344;
  fireEvent.scroll(firstBody);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '生成案件摘要' })).toBeNull());

  await userEvent.click(trigger);
  // 第二次 summaryOptions 仍挂起：已有选项、预览与结果必须留在 DOM 中，不能被 loading 占位替换。
  await waitFor(() => expect(ai.summaryOptions).toHaveBeenCalledTimes(2));
  expect(screen.getByText('已知事实 1 项，关键日期 2 项，待核实 1 项，材料分歧 1 项。')).toBeTruthy();
  expect(screen.getByLabelText('完整发送内容')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: '摘要模型' }).textContent).toContain('deepseek-v4-pro');
  expect((screen.getByText('签收记录').closest('label')!.querySelector('input') as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole('checkbox', { name: /我已核对接收方/ }) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole('button', { name: '确认并发送' }) as HTMLButtonElement).disabled).toBe(true);
  const reopenedBody = container.querySelector('.summary-dialog-body') as HTMLElement;
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
  expect(reopenedBody.scrollTop).toBe(344);

  await act(async () => { resolveRefresh?.(options); });
  await waitFor(() => expect(screen.getByLabelText('完整发送内容').textContent).toContain('包含签收记录'));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
  expect(container.querySelector('.summary-dialog-body')).toBe(reopenedBody);
  expect(reopenedBody.scrollTop).toBe(344);
  expect(screen.getByText('已知事实 1 项，关键日期 2 项，待核实 1 项，材料分歧 1 项。')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: '摘要模型' }).textContent).toContain('deepseek-v4-pro');
  expect((screen.getByText('签收记录').closest('label')!.querySelector('input') as HTMLInputElement).checked).toBe(true);
});