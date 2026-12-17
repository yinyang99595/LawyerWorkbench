// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EvidenceWorkspace } from './evidence-workspace';

const cases = { list: vi.fn() };
const evidence = { list: vi.fn(), listIssues: vi.fn(), matrix: vi.fn() };
beforeEach(() => { vi.clearAllMocks(); cases.list.mockResolvedValue({ items: [{ id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', caseName: '合同纠纷' }] }); evidence.list.mockResolvedValue({ items: [], total: 0 }); evidence.listIssues.mockResolvedValue({ items: [], total: 0 }); evidence.matrix.mockResolvedValue([]); Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { cases, evidence } }); });
afterEach(cleanup);

it('selects a real case before loading its evidence through Preload', async () => {
  render(<EvidenceWorkspace onOpenCase={vi.fn()} />);
  await userEvent.selectOptions(await screen.findByLabelText('选择证据案件'), 'd5779f80-8870-4471-a658-b3f7bbcf1fe2');
  expect(evidence.list).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2' }));
});
