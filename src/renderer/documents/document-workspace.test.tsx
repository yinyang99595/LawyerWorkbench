// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DocumentWorkspace } from './document-workspace';
import { UnsavedChangesProvider } from '../components/unsaved-changes-guard';

const cases = { list: vi.fn() };
const documents = { list: vi.fn(), selectFile: vi.fn(), create: vi.fn(), open: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn() };
beforeEach(() => { vi.clearAllMocks(); cases.list.mockResolvedValue({ items: [{ id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', caseName: '合同纠纷' }] }); documents.list.mockResolvedValue({ items: [], total: 0 }); Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, documents } }); });
afterEach(cleanup);

it('selects a real case before requesting its documents through Preload', async () => {
  render(<DocumentWorkspace onOpenCase={vi.fn()} />);
  await userEvent.selectOptions(await screen.findByLabelText('选择文书案件'), 'd5779f80-8870-4471-a658-b3f7bbcf1fe2');
  expect(documents.list).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2' }));
});

it('guards case selection after a document file has been selected but not saved', async () => {
  cases.list.mockResolvedValue({ items: [{ id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', caseName: '合同纠纷' }, { id: 'b2c7db09-1fe4-43e5-82de-852453a89631', caseName: '劳动争议' }] });
  documents.selectFile.mockResolvedValue({ uploadToken: 'c1b6a8d4-cdb9-4d6a-9bae-15eb7818cbcb', originalFileName: '答辩状.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileSize: 1024 });
  render(<UnsavedChangesProvider><DocumentWorkspace onOpenCase={vi.fn()} /></UnsavedChangesProvider>);
  const selector = await screen.findByLabelText('选择文书案件');
  await userEvent.selectOptions(selector, 'd5779f80-8870-4471-a658-b3f7bbcf1fe2');
  await userEvent.click(await screen.findByRole('button', { name: /添加文书/ }));
  await userEvent.selectOptions(selector, 'b2c7db09-1fe4-43e5-82de-852453a89631');
  expect(await screen.findByRole('dialog', { name: '未保存的修改' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect((selector as HTMLSelectElement).value).toBe('d5779f80-8870-4471-a658-b3f7bbcf1fe2');
  expect(screen.getByDisplayValue('答辩状')).toBeTruthy();
  await userEvent.selectOptions(selector, 'b2c7db09-1fe4-43e5-82de-852453a89631');
  await userEvent.click(screen.getByRole('button', { name: '放弃修改' }));
  expect((selector as HTMLSelectElement).value).toBe('b2c7db09-1fe4-43e5-82de-852453a89631');
});

it('reports a partially failed drop and imports the remaining document only once', async () => {
  const drop = vi.fn().mockResolvedValue([{ uploadToken: 'a', originalFileName: '合同.txt' }, { uploadToken: 'b', originalFileName: '证明.txt' }]);
  Object.assign(documents, { drop });
  documents.create.mockRejectedValueOnce(new Error('busy')).mockResolvedValue({});
  render(<DocumentWorkspace onOpenCase={vi.fn()} />);
  await userEvent.selectOptions(await screen.findByLabelText('选择文书案件'), 'd5779f80-8870-4471-a658-b3f7bbcf1fe2');
  const target = await screen.findByText('批量添加');
  const event = { dataTransfer: { files: [new File(['a'], '合同.txt'), new File(['b'], '证明.txt')] } };
  fireEvent.drop(target, event);
  fireEvent.drop(target, event);
  expect(await screen.findByText(/已添加 1 份，失败 1 份/)).toBeTruthy();
  expect(drop).toHaveBeenCalledOnce();
  expect(documents.create).toHaveBeenCalledTimes(2);
  expect(documents.create).toHaveBeenLastCalledWith(expect.objectContaining({ title: '证明', uploadToken: 'b' }));
});
