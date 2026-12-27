// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DocumentRecord } from '../../shared/documents';
import { defaultUiPreferences } from '../../shared/ui-preferences';
import { FocusReadDialog } from './focus-read-dialog';
import { findHighlightExcerptRange } from './focus-read-highlight';

const record: DocumentRecord = {
  id: 'd1', caseId: 'case-1', title: '转账记录', documentType: '书证', documentDate: null, status: '已定稿',
  description: null, notes: null, storageKey: 'k', originalFileName: '转账记录.txt', mimeType: 'text/plain',
  fileSize: 1024, sha256: 'x', archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null, caseName: '甲案（虚构）'
};
const content = Array.from({ length: 120 }, (_, index) => `第 ${index + 1} 笔：转账金额 ${index + 1}0000 元，附言购房款。`).join('\n');
const documents = { readContent: vi.fn() };
const uiPrefs = { get: vi.fn(), update: vi.fn() };
const tasks = { createFromDraft: vi.fn() };
const taskDrafts = { get: vi.fn(), save: vi.fn(), remove: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  documents.readContent.mockResolvedValue({ content, mimeType: 'text/plain', fileSize: content.length });
  uiPrefs.get.mockResolvedValue(defaultUiPreferences());
  uiPrefs.update.mockResolvedValue(defaultUiPreferences());
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { documents, uiPrefs, cases: { get: vi.fn(), list: vi.fn().mockResolvedValue({ items: [], total: 0 }) }, tasks, taskDrafts } });
});
afterEach(cleanup);

it('findHighlightExcerptRange 支持整段、逐句与切片首尾重叠窗口定位', () => {
  const full = 'AAA\n第 87 笔：转账 87000 元。\nBBB';
  const fullRange = findHighlightExcerptRange(full, '第 87 笔：转账 87000 元。');
  expect(fullRange).not.toBeNull();
  expect(full.slice(fullRange!.start, fullRange!.end)).toBe('第 87 笔：转账 87000 元。');
  expect(findHighlightExcerptRange('正文第一句。正文第二句。', '不存在的标题\n正文第二句。')).toEqual({ start: 6, end: 12 });
  const overlap = '甲'.repeat(10) + '切片从句子中间开始的部分仍然可以定位' + '乙'.repeat(20);
  const overlapRange = findHighlightExcerptRange(overlap, '切片从句子中间开始的部分仍然可以定位');
  expect(overlapRange).toEqual({ start: 10, end: 28 });
  expect(findHighlightExcerptRange(overlap, '完全无关的片段')).toBeNull();
});

it('从来源回看时高亮并定位片段，不覆盖阅读位置，可直接返回刚才的回答', async () => {
  const onClose = vi.fn();
  const onReturnToAnswer = vi.fn();
  const { container } = render(<FocusReadDialog
    document={record} caseId="case-1" onClose={onClose}
    highlightExcerpt={'第 87 笔：转账金额 870000 元，附言购房款。'}
    highlightKey="k-1" persistReadingState={false} onReturnToAnswer={onReturnToAnswer}
  />);
  await screen.findByText(/第 87 笔/);
  const mark = container.querySelector('mark.assistant-source-highlight');
  expect(mark?.textContent).toBe('第 87 笔：转账金额 870000 元，附言购房款。');
  expect(screen.getByText(/已定位到来源片段 · 只读原文 · 可返回刚才的回答/)).toBeTruthy();
  expect(uiPrefs.update).not.toHaveBeenCalled();
  expect(uiPrefs.get).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: '返回刚才的回答' }));
  expect(onReturnToAnswer).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});

it('片段未命中时如实提示并仍可返回，不错误声称已定位', async () => {
  const { container } = render(<FocusReadDialog
    document={record} caseId="case-1" onClose={vi.fn()}
    highlightExcerpt="原文中不存在的摘录" persistReadingState={false} onReturnToAnswer={vi.fn()}
  />);
  await screen.findByText(/第 87 笔/);
  expect(container.querySelector('mark.assistant-source-highlight')).toBeNull();
  expect(screen.getByText(/未能在原文中精确定位片段，已打开原文供人工核对/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '返回刚才的回答' })).toBeTruthy();
});