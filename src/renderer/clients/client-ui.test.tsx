// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientRecord } from '../../shared/clients';
import { ClientDetail } from './client-detail';
import { ClientForm } from './client-form';
import { ClientList } from './client-list';

const client: ClientRecord = { id: 'c3e58320-7ccd-4c05-af94-217daa62e34c', name: '测试客户', clientType: '企业', phone: '021-55551234', email: 'contact@example.test', address: null, notes: null, archivedAt: null, createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z', deletedAt: null, caseCount: 1 };
const clientsApi = { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), remove: vi.fn(), restore: vi.fn(), getCases: vi.fn(), getDashboard: vi.fn() };
const casesApi = { get: vi.fn() };
beforeEach(() => { vi.clearAllMocks(); Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { system: { getStartupState: vi.fn() }, clients: clientsApi, cases: casesApi } }); });
afterEach(() => cleanup());

describe('客户管理界面', () => {
  it('显示空客户列表并进入新建流程', async () => { clientsApi.list.mockResolvedValue({ items: [], total: 0 }); const onCreate = vi.fn(); render(<ClientList onCreate={onCreate} onOpen={vi.fn()} />); await screen.findByText('暂无客户'); await userEvent.click(screen.getAllByRole('button', { name: '新建客户' })[1]); expect(onCreate).toHaveBeenCalledOnce(); });
  it('校验并提交客户表单', async () => { const onSave = vi.fn().mockResolvedValue(undefined); render(<ClientForm onSave={onSave} onCancel={vi.fn()} />); await userEvent.click(screen.getByRole('button', { name: '保存客户' })); expect(await screen.findByText('请填写客户名称。')).toBeTruthy(); await userEvent.type(screen.getAllByRole('textbox')[0], '新客户'); await userEvent.click(screen.getByRole('button', { name: '保存客户' })); expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: '新客户', clientType: '个人' })); });
  it('加载关联案件并提供编辑和删除命令', async () => { clientsApi.get.mockResolvedValue(client); clientsApi.getCases.mockResolvedValue([{ id: 'd5779f80-8870-4471-a658-b3f7bbcf1fe2', caseName: '关联案件', caseNumber: null, caseType: '合同', status: '审理中', updatedAt: '2026-03-01T00:00:00.000Z', deletedAt: null }]); vi.spyOn(window, 'confirm').mockReturnValue(true); const onEdit = vi.fn(); render(<ClientDetail id={client.id} onBack={vi.fn()} onEdit={onEdit} onOpenCase={vi.fn()} />); await screen.findByRole('button', { name: /关联案件/ }); await userEvent.click(screen.getByRole('button', { name: /编辑/ })); expect(onEdit).toHaveBeenCalledWith(client); await userEvent.click(screen.getByRole('button', { name: /^删除$/ })); expect(clientsApi.remove).toHaveBeenCalledWith(client.id); });
});
