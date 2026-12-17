// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CaseDashboardView } from './case-dashboard';

const cases = { getDashboard: vi.fn() };
const clients = { getDashboard: vi.fn() };
const dashboard = { get: vi.fn() };
beforeEach(() => { vi.clearAllMocks(); cases.getDashboard.mockResolvedValue({ currentCaseCount: 1, inProgressCaseCount: 1, upcomingHearings: [], recentCases: [] }); clients.getDashboard.mockResolvedValue({ totalClientCount: 0, recentCreatedClients: [], recentUpdatedClients: [] }); dashboard.get.mockResolvedValue({ evidenceCount: 3, pendingEvidenceCount: 2, issueCount: 4, unresolvedIssueCount: 3, recentEvidence: [{ id: 'e1', case_id: 'c1', case_name: '合同纠纷', title: '银行流水' }], recentIssues: [{ id: 'i1', case_id: 'c2', case_name: '劳动争议', title: '是否付款' }] }); Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, clients, dashboard } }); });
afterEach(cleanup);
it('renders real dashboard evidence and issue data from Preload', async () => { render(<CaseDashboardView onCreate={vi.fn()} onOpen={vi.fn()} onBrowse={vi.fn()} onBrowseClients={vi.fn()} />); expect(await screen.findByText('3 / 2')).toBeTruthy(); expect(screen.getByText('4 / 3')).toBeTruthy(); expect(screen.getByText('银行流水')).toBeTruthy(); expect(screen.getByText('案件：合同纠纷')).toBeTruthy(); expect(screen.getByText('是否付款')).toBeTruthy(); expect(dashboard.get).toHaveBeenCalledOnce(); });
