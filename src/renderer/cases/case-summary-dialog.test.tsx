// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  await userEvent.click(sourceButtons[0]);
  await userEvent.click(sourceButtons[1]);
  expect(onOpenSource).toHaveBeenNthCalledWith(1, expect.objectContaining({ number: 2, kind: 'document', targetId: docA }));
  expect(onOpenSource).toHaveBeenNthCalledWith(2, expect.objectContaining({ number: 3, kind: 'document', targetId: docB }));
  expect(screen.queryByRole('button', { name: /来源 99/ })).toBeNull();
});