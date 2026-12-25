// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DocumentPanel } from './document-panel';

const documents = { list: vi.fn(), selectFile: vi.fn(), create: vi.fn(), open: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn(), readContent: vi.fn() };
const record = { id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', caseId: 'c1', caseName: '合同纠纷', title: '起诉状', documentType: '起诉状', documentDate: null, status: '草稿', description: null, notes: null, storageKey: 'objects/aa/80af49dc-6c14-4913-aa5a-d12561e716ca', originalFileName: '起诉状.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileSize: 1024, sha256: 'a'.repeat(64), archivedAt: null, createdAt: '2026-11-17T00:00:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', deletedAt: null };

beforeEach(() => { vi.clearAllMocks(); documents.list.mockResolvedValue({ items: [record], total: 1 }); documents.remove.mockResolvedValue(undefined); Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { documents } }); });
afterEach(cleanup);

it('requires confirmation before deleting a document and refreshes after success', async () => {
  render(<DocumentPanel caseId="c1" />);
  await userEvent.click(await screen.findByRole('button', { name: '删除文书' }));
  expect(screen.getByText('底层存在恢复能力，但当前没有完整的已删除文书界面，不能承诺可直接从界面恢复。')).toBeTruthy();
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
  expect(documents.remove).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('button', { name: '删除文书' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除文书' }));
  expect(documents.remove).toHaveBeenCalledOnce(); expect(documents.remove).toHaveBeenCalledWith(record.id);
  expect(await screen.findByText('已将“起诉状”移入已删除状态。')).toBeTruthy(); expect(documents.list.mock.calls.length).toBeGreaterThan(1);
});

it('keeps the document confirmation open after failure for retry', async () => {
  documents.remove.mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce(undefined);
  render(<DocumentPanel caseId="c1" />);
  await userEvent.click(await screen.findByRole('button', { name: '删除文书' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除文书' }));
  expect(await screen.findByText('文书删除失败，请稍后重试。')).toBeTruthy();
  expect(within(screen.getByRole('dialog')).getByText('起诉状')).toBeTruthy();
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除文书' }));
  expect(documents.remove).toHaveBeenCalledTimes(2);
});

it('does not repeat a successful document write when its list refresh fails', async () => {
  documents.selectFile.mockResolvedValue({ uploadToken: 'b2c7db09-1fe4-43e5-82de-852453a89631', originalFileName: '答辩状.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileSize: 1024 });
  documents.create.mockResolvedValue(undefined);
  documents.list.mockReset()
    .mockResolvedValueOnce({ items: [record], total: 1 })
    .mockRejectedValueOnce(new Error('refresh failed'))
    .mockResolvedValueOnce({ items: [record], total: 1 });
  render(<DocumentPanel caseId="c1" />);
  await screen.findByText('起诉状');
  await userEvent.click(screen.getByRole('button', { name: /添加文书/ }));
  await userEvent.click(await screen.findByRole('button', { name: '保存文书' }));
  expect(await screen.findByText('写入已经完成，但列表刷新失败。')).toBeTruthy();
  expect(documents.create).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect(documents.create).toHaveBeenCalledOnce();
  expect(await screen.findByText('文书已保存。')).toBeTruthy();
});

it('offers in-app focused reading for plain-text documents only', async () => {
  const txtRecord = { ...record, id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe3', title: '庭审笔记', originalFileName: '庭审笔记.txt', mimeType: 'text/plain' };
  documents.list.mockResolvedValue({ items: [txtRecord], total: 1 });
  documents.readContent.mockResolvedValue({ content: '庭审内容', mimeType: 'text/plain', fileSize: 10 });
  render(<DocumentPanel caseId="c1" />);
  await userEvent.click(await screen.findByRole('button', { name: '专注阅读：庭审笔记' }));
  expect(await screen.findByRole('dialog', { name: /专注阅读：庭审笔记/ })).toBeTruthy();
  expect(await screen.findByText(/庭审内容/)).toBeTruthy();
  expect(documents.readContent).toHaveBeenCalledWith(txtRecord.id);

  cleanup();
  documents.list.mockResolvedValue({ items: [record], total: 1 });
  render(<DocumentPanel caseId="c1" />);
  await screen.findByText('起诉状');
  expect(screen.queryByRole('button', { name: /专注阅读/ })).toBeNull();
});
