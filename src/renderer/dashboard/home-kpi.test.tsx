// @vitest-environment jsdom
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CaseDashboard } from '../../shared/cases';
import { HomeKpiTiles, type HomeData, type HomeHandlers } from './home-modules';

afterEach(cleanup);

const handlers: HomeHandlers = {
  create: vi.fn(),
  openVisit: vi.fn(),
  openSchedule: vi.fn(),
  onOpen: vi.fn(),
  onBrowse: vi.fn(),
  onBrowseClients: vi.fn(),
  onOpenClient: vi.fn(),
  openCaseTarget: vi.fn(),
  completeTask: vi.fn()
};

const dashboard = {
  today: '2026-12-25',
  currentCaseCount: 6,
  inProgressCaseCount: 3,
  deadlines: [
    { id: 't1', title: '核对证据材料', dueDate: '2026-12-25', caseId: 'c1', caseName: '供应合同纠纷' },
    { id: 't2', title: '补充授权委托手续', dueDate: '2026-12-23', caseId: 'c1', caseName: '供应合同纠纷' },
    { id: 't3', title: '准备仲裁答辩', dueDate: '2026-12-28', caseId: 'c2', caseName: '劳动争议仲裁' }
  ],
  appointments: [],
  upcomingHearings: [],
  recentCases: []
} as unknown as CaseDashboard;

const data: HomeData = {
  dashboard,
  clientDashboard: {
    totalClientCount: 12,
    recentCreatedClients: [],
    recentUpdatedClients: [{ id: 'cl1', name: '星河科技有限公司' } as never]
  },
  evidenceDashboard: {
    evidenceCount: 4,
    pendingEvidenceCount: 1,
    issueCount: 0,
    unresolvedIssueCount: 0,
    recentEvidence: [],
    recentIssues: []
  }
};

function tileFor(label: string): HTMLElement {
  const tile = Array.from(document.querySelectorAll('.kpi-tile')).find((node) => (node.textContent ?? '').includes(label));
  if (!tile) throw new Error('未找到 KPI 磁贴:' + label);
  return tile as HTMLElement;
}

it('"客户总数"磁贴的副文案只描述客户自身,不再混入证据统计', () => {
  render(<HomeKpiTiles data={data} handlers={handlers} />);
  const sub = tileFor('客户总数').querySelector('.kpi-sub')?.textContent ?? '';
  expect(sub).not.toContain('证据');
  expect(sub).toBe('近期更新 1 位');
});

it('"7 天内到期"磁贴不显示逾期数量,逾期单独作为紧迫警示出现', () => {
  render(<HomeKpiTiles data={data} handlers={handlers} />);
  const upcoming = tileFor('7 天内到期');
  expect(upcoming.querySelector('.kpi-sub')?.textContent ?? '').not.toContain('逾期');
  expect(upcoming.querySelector('.kpi-value')?.textContent).toBe('1');
  const todayTile = tileFor('今日期限');
  expect(todayTile.querySelector('.kpi-flag')?.textContent).toBe('逾期 1');
  expect(todayTile.querySelector('.kpi-value')?.textContent).toBe('1');
});
