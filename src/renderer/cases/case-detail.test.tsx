// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultUiPreferences } from '../../shared/ui-preferences';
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

const cases = { get: vi.fn(), getClients: vi.fn(), update: vi.fn() };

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

it('persists the detail tab and restores the remembered scroll position per case', async () => {
  const uiPrefs = { get: vi.fn(), update: vi.fn() };
  uiPrefs.get.mockResolvedValue({ ...defaultUiPreferences(), caseMemory: { c1: { tab: 'documents', scrollY: 240, updatedAt: new Date().toISOString() } } });
  uiPrefs.update.mockResolvedValue(undefined);
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, uiPrefs } });
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  render(<CaseDetail id="c1" initialTab="overview" onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
  await screen.findByText('合同纠纷');
  await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 240));
  await userEvent.click(screen.getByRole('button', { name: '证据' }));
  await waitFor(() => expect(uiPrefs.update).toHaveBeenCalledWith(expect.objectContaining({ caseMemory: { c1: expect.objectContaining({ tab: 'evidence' }) } })));
  scrollTo.mockRestore();
});

it('edits overview fields in place with real save status, keeps input on failure and retries', async () => {
  const record = { id: 'c1', caseName: '合同纠纷', caseNumber: null, caseType: '民事', status: '审理中', court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-11-17T00:00:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', deletedAt: null };
  cases.get.mockResolvedValue(record);
  cases.update.mockRejectedValueOnce(new Error('法院不能超过 200 个字符。'));
  cases.update.mockResolvedValue({ ...record, court: '上海市第一中级人民法院' });
  render(<CaseDetail id="c1" initialTab="overview" onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
  await screen.findByText('合同纠纷');
  await userEvent.click(screen.getByRole('button', { name: '编辑法院' }));
  const input = screen.getByLabelText('编辑法院');
  await userEvent.type(input, '上海市第一中级人民法院');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByText(/法院不能超过/)).toBeTruthy();
  expect((input as HTMLInputElement).value).toBe('上海市第一中级人民法院');
  await userEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(cases.update).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('已保存')).toBeTruthy();
  await waitFor(() => expect(cases.update).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c1', court: '上海市第一中级人民法院' })));
});

it('collapses the auxiliary client section and persists the preference', async () => {
  cases.get.mockResolvedValue({ id: 'c1', caseName: '合同纠纷', caseNumber: null, caseType: '民事', status: '审理中', court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-11-17T00:00:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', deletedAt: null });
  cases.getClients.mockResolvedValue([{ id: 'cl1', name: '客户甲', clientType: '公司', phone: null, email: null, isPrimary: true, deletedAt: null }]);
  const uiPrefs = { get: vi.fn().mockResolvedValue(defaultUiPreferences()), update: vi.fn().mockResolvedValue(undefined) };
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, uiPrefs } });
  render(<CaseDetail id="c1" initialTab="overview" onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
  expect(await screen.findByText('客户甲')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '收起辅助区' }));
  await waitFor(() => expect(uiPrefs.update).toHaveBeenCalledWith({ workspace: { auxCollapsed: true } }));
  expect(screen.queryByText('客户甲')).toBeNull();
  expect(screen.getByRole('button', { name: '展开辅助区' })).toBeTruthy();
});

it('“更多”菜单：局部 Esc 关闭并返还焦点、外部点击和 Tab/失焦关闭', async () => {
  render(<CaseDetail id="c1" initialTab="overview" onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
  await screen.findByText('合同纠纷');
  const trigger = screen.getByRole('button', { name: /更多 ·/ });
  fireEvent.click(trigger);
  expect(await screen.findByRole('menu')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);

  fireEvent.click(trigger);
  await screen.findByRole('menu');
  fireEvent.pointerDown(document.body);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

  fireEvent.click(trigger);
  await screen.findByRole('menu');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Tab' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});
