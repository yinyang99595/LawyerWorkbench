// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GlobalSearchResults } from './global-search-results';

const cases = { list: vi.fn() };
const clients = { list: vi.fn() };
const documents = { list: vi.fn() };
const evidence = { searchGlobal: vi.fn() };
const onOpenCase = vi.fn();
const onOpenClient = vi.fn();
const onOpenCaseWorkspace = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  cases.list.mockResolvedValue({ items: [] });
  clients.list.mockResolvedValue({ items: [] });
  documents.list.mockResolvedValue({ items: [{ id: 'd1', caseId: 'c3', caseName: '建设工程纠纷', title: '起诉状', documentType: '起诉状', status: '草稿' }] });
  evidence.searchGlobal.mockResolvedValue({ evidence: [{ id: 'e1', case_id: 'c1', case_name: '合同纠纷', title: '银行流水', evidence_type: '书证', status: '待整理' }], issues: [{ id: 'i1', case_id: 'c2', case_name: '劳动争议', title: '是否拖欠工资', status: '待分析', priority: '高' }] });
  onOpenCaseWorkspace.mockResolvedValue(true);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, clients, documents, evidence, tasks: { list: vi.fn().mockResolvedValue({ items: [] }) }, calendar: { search: vi.fn().mockResolvedValue([]) } } });
});
afterEach(cleanup);

it('queries bounded document metadata and opens the matching case workspace for every result type', async () => {
  render(<GlobalSearchResults onSchedule={vi.fn()} query="银行" onOpenCase={onOpenCase} onOpenClient={onOpenClient} onOpenCaseWorkspace={onOpenCaseWorkspace} />);
  expect(await screen.findByText('[文书] 起诉状')).toBeTruthy();
  expect(documents.list).toHaveBeenCalledWith({ query: '银行', scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 });
  expect(evidence.searchGlobal).toHaveBeenCalledWith('银行', 20);

  await userEvent.click(screen.getByText('[文书] 起诉状'));
  await userEvent.click(screen.getByRole('button', { name: /银行\s*流水/ }));
  await userEvent.click(screen.getByText('[争议焦点] 是否拖欠工资'));
  expect(onOpenCaseWorkspace).toHaveBeenNthCalledWith(1, 'c3', 'documents', 'd1');
  expect(onOpenCaseWorkspace).toHaveBeenNthCalledWith(2, 'c1', 'evidence', 'e1');
  expect(onOpenCaseWorkspace).toHaveBeenNthCalledWith(3, 'c2', 'issues', 'i1');
});

it('does not query every domain for an empty search', async () => {
  render(<GlobalSearchResults onSchedule={vi.fn()} query="" onOpenCase={onOpenCase} onOpenClient={onOpenClient} onOpenCaseWorkspace={onOpenCaseWorkspace} />);
  expect(await screen.findByText('输入关键词开始搜索')).toBeTruthy();
  expect(cases.list).not.toHaveBeenCalled();
  expect(clients.list).not.toHaveBeenCalled();
  expect(documents.list).not.toHaveBeenCalled();
  expect(evidence.searchGlobal).not.toHaveBeenCalled();
});

it('shows a navigation failure instead of keeping an inactive result button', async () => {
  onOpenCaseWorkspace.mockResolvedValueOnce(false);
  render(<GlobalSearchResults onSchedule={vi.fn()} query="银行" onOpenCase={onOpenCase} onOpenClient={onOpenClient} onOpenCaseWorkspace={onOpenCaseWorkspace} />);
  await userEvent.click(await screen.findByRole('button', { name: /银行\s*流水/ }));
  expect(await screen.findByText('无法打开关联案件或对应工作区，请刷新后重试。')).toBeTruthy();
});
