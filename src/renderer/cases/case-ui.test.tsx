// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord } from '../../shared/cases';
import { CaseDetail } from './case-detail';
import { CaseForm } from './case-form';
import { CaseWorkspace } from './case-workspace';
import { CaseRail } from './case-rail';

const caseRecord: CaseRecord = {
  id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', caseName: '测试案件', caseNumber: '（2026）测01号', caseType: '合同', status: '审理中', court: '测试法院', judge: null,
  filingDate: '2026-03-01', hearingDate: '2026-04-01', amount: '100.00', description: null, notes: null,
  primaryClientId: null, archivedAt: null, archivedFromStatus: null, createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z', deletedAt: null
};

const casesApi = {
  list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), setStatus: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn(), restore: vi.fn(), getDashboard: vi.fn(), getClients: vi.fn()
};
const clientsApi = { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn(), restore: vi.fn(), getCases: vi.fn(), getDashboard: vi.fn() };
const documentsApi = { selectFile: vi.fn(), list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn(), restore: vi.fn(), open: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  clientsApi.list.mockResolvedValue({ items: [], total: 0 });
  casesApi.getClients.mockResolvedValue([]);
  documentsApi.list.mockResolvedValue({ items: [], total: 0 });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { system: { getStartupState: vi.fn() }, cases: casesApi, clients: clientsApi, documents: documentsApi } });
});

afterEach(() => cleanup());

describe('案件管理界面', () => {
  it('显示空工作区并进入新建流程', async () => {
    casesApi.list.mockResolvedValue({ items: [], total: 0 });
    const onCreate = vi.fn();
    render(<CaseWorkspace detailTab="overview" onSelect={vi.fn()} onCreate={onCreate} onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText('选择案件开始工作');
    await userEvent.click(screen.getAllByRole('button', { name: '新建案件' })[1]);
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it('案件窄列表渲染记录并把选择交给工作区', async () => {
    casesApi.list.mockResolvedValue({ items: [caseRecord], total: 1 });
    const onSelect = vi.fn();
    render(<CaseRail selectedId={undefined} onSelect={onSelect} onCreate={vi.fn()} />);
    const row = await screen.findByText('测试案件');
    await userEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: caseRecord.id }));
  });

  it('校验并提交新建案件表单', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<CaseForm onSave={onSave} onCancel={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: '保存案件' }));
    expect(await screen.findByText('请填写案件名称。')).toBeTruthy();
    await userEvent.type(screen.getAllByRole('textbox')[0], '新建案件');
    await userEvent.click(screen.getByRole('button', { name: '保存案件' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ caseName: '新建案件', status: '咨询' }));
  });

  it('加载案件详情并可进入编辑', async () => {
    casesApi.get.mockResolvedValue(caseRecord);
    const onEdit = vi.fn();
    render(<CaseDetail id={caseRecord.id} onBack={vi.fn()} onEdit={onEdit} onChanged={vi.fn()} />);
    await screen.findByText('测试案件');
    await userEvent.click(screen.getByRole('button', { name: '编辑' }));
    expect(onEdit).toHaveBeenCalledWith(caseRecord);
  });

  it('在案件详情显示文书空状态和添加入口', async () => {
    casesApi.get.mockResolvedValue(caseRecord);
    render(<CaseDetail id={caseRecord.id} onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText('测试案件');
    await userEvent.click(screen.getByRole('button', { name: '文书' }));
    expect(await screen.findByText('暂无文书')).toBeTruthy();
    expect(screen.getByRole('button', { name: /添加文书/ })).toBeTruthy();
  });

  it('删除案件前确认，并对已删除案件提供恢复操作', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    casesApi.get.mockResolvedValue(caseRecord);
    render(<CaseDetail id={caseRecord.id} onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText('测试案件');
    await userEvent.click(screen.getByRole('button', { name: /^删除$/ }));
    expect(casesApi.remove).toHaveBeenCalledWith(caseRecord.id);

    casesApi.get.mockResolvedValue({ ...caseRecord, deletedAt: '2026-03-02T00:00:00.000Z' });
    render(<CaseDetail id={caseRecord.id} onBack={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
    await screen.findAllByText('测试案件');
    await userEvent.click(screen.getAllByRole('button', { name: /恢复案件/ })[0]);
    expect(casesApi.restore).toHaveBeenCalledWith(caseRecord.id);
  });
});
