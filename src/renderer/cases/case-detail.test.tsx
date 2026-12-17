// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CaseDetail } from './case-detail';
import { UnsavedChangesProvider } from '../components/unsaved-changes-guard';

vi.mock('../documents/document-panel', () => ({ DocumentPanel: () => <div>文书工作区</div> }));
vi.mock('../evidence/evidence-panel', () => ({ EvidencePanel: () => <div>证据工作区</div> }));
vi.mock('../evidence/issue-panel', async () => {
  const { useState } = await import('react');
  const { useDirtyRegistration, useDirtySnapshot } = await import('../components/unsaved-changes-guard');
  return { IssuePanel: () => {
    const [value, setValue] = useState('');
    const { dirty, restoreBaseline } = useDirtySnapshot({ value });
    useDirtyRegistration({ id: 'case-detail-issue-draft', dirty, saving: false, onDiscard: () => setValue(restoreBaseline().value) });
    return <><div>争议焦点工作区</div><input aria-label="焦点草稿" value={value} onChange={(event) => setValue(event.target.value)} /></>;
  } };
});
vi.mock('../evidence/matrix-panel', () => ({ MatrixPanel: () => <div>证据矩阵工作区</div> }));

const cases = { get: vi.fn(), getClients: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  cases.get.mockResolvedValue({ id: 'c1', caseName: '合同纠纷', caseNumber: null, caseType: '民事', status: '审理中', court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-11-17T00:00:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', deletedAt: null });
  cases.getClients.mockResolvedValue([]);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases } });
});
afterEach(cleanup);

it('uses the requested case-detail workspace tab and updates it for search navigation', async () => {
  const props = { id: 'c1', onBack: vi.fn(), onEdit: vi.fn(), onChanged: vi.fn() };
  const view = render(<CaseDetail {...props} initialTab="documents" />);
  expect(await screen.findByText('文书工作区')).toBeTruthy();

  view.rerender(<CaseDetail {...props} initialTab="issues" />);
  expect(await screen.findByText('争议焦点工作区')).toBeTruthy();
});

it('guards a dirty issue editor before changing case-detail tabs', async () => {
  const props = { id: 'c1', onBack: vi.fn(), onEdit: vi.fn(), onChanged: vi.fn() };
  render(<UnsavedChangesProvider><CaseDetail {...props} initialTab="issues" /></UnsavedChangesProvider>);
  await userEvent.type(await screen.findByLabelText('焦点草稿'), '未保存说明');
  await userEvent.click(screen.getByRole('button', { name: '文书' }));
  expect(await screen.findByRole('dialog', { name: '未保存的修改' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect((screen.getByLabelText('焦点草稿') as HTMLInputElement).value).toBe('未保存说明');
  await userEvent.click(screen.getByRole('button', { name: '文书' }));
  await userEvent.click(screen.getByRole('button', { name: '放弃修改' }));
  expect(await screen.findByText('文书工作区')).toBeTruthy();
});
