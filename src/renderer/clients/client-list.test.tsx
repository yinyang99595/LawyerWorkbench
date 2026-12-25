// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientList } from './client-list';

const clients = { list: vi.fn() };

const seedClients = [
  { id: 'c1', name: '星河科技有限公司', clientType: '企业', phone: '010-12345678', email: 'a@example.com', caseCount: 2, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null },
  { id: 'c2', name: '陈建国', clientType: '个人', phone: '13900000000', email: null, caseCount: 1, createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z', deletedAt: null }
];

beforeEach(() => {
  vi.clearAllMocks();
  clients.list.mockResolvedValue({ items: seedClients, total: seedClients.length });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { clients } });
});
afterEach(cleanup);

it('客户表真实数据渲染:两行客户都可见,计数与筛选控件分行对齐', async () => {
  render(<ClientList onCreate={vi.fn()} onOpen={vi.fn()} />);
  expect(await screen.findByText('星河科技有限公司')).toBeTruthy();
  expect(screen.getByText('陈建国')).toBeTruthy();
  const bar = document.querySelector('.list-scope-bar');
  expect(bar).toBeTruthy();
  const meta = bar?.querySelector('.list-scope-meta');
  expect(meta).toBeTruthy();
  // "清空筛选"与"共 N 项"在同一行容器内,不再与范围标签挤在一起
  expect(meta?.querySelector('.text-button')?.textContent).toBe('清空筛选');
  expect(meta?.querySelector('.list-scope-count')?.textContent).toBe('共 2 项');
  expect(bar?.querySelector('.list-scope-tabs')).toBeTruthy();
});

it('客户表行可以 Tab 聚焦并用回车打开', async () => {
  const onOpen = vi.fn();
  render(<ClientList onCreate={vi.fn()} onOpen={onOpen} />);
  const cell = await screen.findByText('星河科技有限公司');
  const row = cell.closest('tr') as HTMLTableRowElement;
  expect(row.tabIndex).toBe(0);
  row.focus();
  expect(document.activeElement).toBe(row);
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' })));
});

it('客户表行也支持空格键打开', async () => {
  const onOpen = vi.fn();
  render(<ClientList onCreate={vi.fn()} onOpen={onOpen} />);
  const cell = await screen.findByText('陈建国');
  const row = cell.closest('tr') as HTMLTableRowElement;
  row.focus();
  await userEvent.keyboard(' ');
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'c2' })));
});

it('空状态的"新建客户"降级为次要按钮,页面标题处保留唯一实心主按钮', async () => {
  clients.list.mockResolvedValue({ items: [], total: 0 });
  render(<ClientList onCreate={vi.fn()} onOpen={vi.fn()} />);
  await screen.findByText('暂无客户');
  const emptyButton = document.querySelector('.empty-state button');
  expect(emptyButton?.className).toContain('secondary-button');
  const primary = document.querySelectorAll('button.primary-button');
  expect(primary).toHaveLength(1);
});
