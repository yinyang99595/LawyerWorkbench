// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { RecentVisitsModule, type HomeHandlers } from './home-modules';

afterEach(cleanup);

function handlers(resumeVisit: HomeHandlers['resumeVisit']): HomeHandlers {
  return {
    create: vi.fn(), openVisit: vi.fn(), resumeVisit, openSchedule: vi.fn(), onOpen: vi.fn(), onBrowse: vi.fn(),
    onBrowseClients: vi.fn(), onOpenClient: vi.fn(), openCaseTarget: vi.fn(), completeTask: vi.fn()
  };
}

it('keeps the continue entry in place and retries in place when opening fails', async () => {
  const resumeVisit = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const visit = {
    type: '案件' as const, id: 'case-a', name: '甲案 · 买卖合同纠纷', at: '2026-12-27T10:00:00.000Z',
    resume: { tab: 'documents' as const, tabLabel: '文书', record: { kind: 'document' as const, id: 'doc-1', title: '转账回单' } }
  };
  render(<RecentVisitsModule data={{ visits: [visit] }} handlers={handlers(resumeVisit)} />);
  expect(screen.getByText('继续查看 · 甲案 · 买卖合同纠纷 / 文书 / 转账回单')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /继续查看 · 甲案/ }));
  expect(await screen.findByText(/入口已保留，点击重试/)).toBeTruthy();
  expect(screen.getByText('继续查看 · 甲案 · 买卖合同纠纷 / 文书 / 转账回单')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /继续查看 · 甲案/ }));
  await waitFor(() => expect(resumeVisit).toHaveBeenCalledTimes(2));
});

it('labels a removed record and explains it will return to the case list', () => {
  const visit = {
    type: '案件' as const, id: 'case-b', name: '乙案 · 劳动争议', at: '2026-12-27T10:00:00.000Z',
    resume: { tab: 'documents' as const, tabLabel: '文书', record: { kind: 'document' as const, id: 'doc-gone', title: null } }
  };
  render(<RecentVisitsModule data={{ visits: [visit] }} handlers={handlers(vi.fn())} />);
  expect(screen.getByText('继续查看 · 乙案 · 劳动争议 / 文书（原记录已移除）')).toBeTruthy();
  expect(screen.getByText(/原记录已移除，将回到本案列表/)).toBeTruthy();
});