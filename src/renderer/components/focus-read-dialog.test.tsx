// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultUiPreferences, type UiPreferences } from '../../shared/ui-preferences';
import type { DocumentRecord } from '../../shared/documents';
import { FocusReadDialog } from './focus-read-dialog';

const record: DocumentRecord = {
  id: 'd1', caseId: 'case-1', title: '庭审笔记', documentType: '其他', documentDate: null, status: '草稿',
  description: null, notes: null, storageKey: 'k', originalFileName: 'notes.txt', mimeType: 'text/plain',
  fileSize: 42, sha256: 'x', archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null, caseName: '供应合同纠纷'
};

const documents = { readContent: vi.fn() };
const uiPrefs = { get: vi.fn(), update: vi.fn() };
let stored: UiPreferences;
beforeEach(() => {
  vi.clearAllMocks();
  stored = defaultUiPreferences();
  documents.readContent.mockResolvedValue({ content: '庭审内容\n第二行', mimeType: 'text/plain', fileSize: 42 });
  uiPrefs.get.mockImplementation(async () => stored);
  uiPrefs.update.mockImplementation(async (patch: Parameters<typeof uiPrefs.update>[0]) => { stored = { ...stored, ...patch } as typeof stored; return stored; });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { documents, uiPrefs } });
});
afterEach(cleanup);

it('loads the text content in-app and shows the read-only notice', async () => {
  render(<FocusReadDialog document={record} caseId="case-1" onClose={vi.fn()} />);
  expect(await screen.findByText(/庭审内容/)).toBeTruthy();
  expect(screen.getByText(/只读视图 · 不修改原文件/)).toBeTruthy();
  expect(documents.readContent).toHaveBeenCalledWith('d1');
});

it('shows a failed load with retry and recovers', async () => {
  documents.readContent.mockRejectedValueOnce(new Error('文件过大，无法在应用内加载，请打开只读副本。'));
  render(<FocusReadDialog document={record} caseId="case-1" onClose={vi.fn()} />);
  expect(await screen.findByText(/文件过大/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText(/庭审内容/)).toBeTruthy();
  expect(documents.readContent).toHaveBeenCalledTimes(2);
});

it('closes with Escape and restores focus to the trigger element', async () => {
  const trigger = document.createElement('button');
  document.body.appendChild(trigger);
  trigger.focus();
  const onClose = vi.fn();
  const view = render(<FocusReadDialog document={record} caseId="case-1" onClose={onClose} />);
  await screen.findByText(/庭审内容/);
  await userEvent.keyboard('{Escape}');
  expect(onClose).toHaveBeenCalledOnce();
  view.unmount();
  expect(document.activeElement).toBe(trigger);
  trigger.remove();
});

it('persists reading position changes merged into the case memory (restore verified in E2E)', async () => {
  const at = new Date().toISOString();
  stored = { ...stored, caseMemory: { 'case-1': { tab: 'documents', scrollY: 80, lastDocumentId: 'd1', lastDocumentScrollY: 120, updatedAt: at } } };
  render(<FocusReadDialog document={record} caseId="case-1" onClose={vi.fn()} />);
  const content = await screen.findByText(/庭审内容/);
  const article = content.closest('article') as HTMLElement;
  // jsdom 无布局引擎,scrollTop 赋值需实例属性承载;浏览器中的恢复路径由 E2E 验证。
  Object.defineProperty(article, 'scrollTop', { value: 120, writable: true, configurable: true });
  article.scrollTop = 300;
  fireEvent.scroll(article);
  await waitFor(() => expect(uiPrefs.update).toHaveBeenCalledWith(expect.objectContaining({
    caseMemory: { 'case-1': expect.objectContaining({ lastDocumentId: 'd1', lastDocumentScrollY: 300, tab: 'documents', scrollY: 80 }) }
  })));
});