// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsPage } from './settings-page';
import { pickSelectOption } from '../test-utils/custom-select';

const settings = { get: vi.fn(), update: vi.fn(), createBackup: vi.fn(), restoreBackup: vi.fn() };
const assistant = { getRules: vi.fn(), saveRules: vi.fn(), resetRules: vi.fn() };
beforeEach(() => { vi.clearAllMocks(); settings.get.mockResolvedValue({ version: 1, language: 'zh-CN', theme: 'system', backupDirectory: null }); settings.update.mockResolvedValue({ version: 1, language: 'zh-CN', theme: 'dark', backupDirectory: null }); settings.createBackup.mockResolvedValue({ createdAt: '2026-09-13T00:00:00.000Z', databaseSchemaVersion: 8, entryCount: 3 }); assistant.getRules.mockResolvedValue({ builtin: '内置规则内容', content: '内置规则内容', customized: false, updatedAt: null }); Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { settings, assistant } }); });
afterEach(cleanup);

it('loads, saves configuration and creates a backup only through Preload', async () => {
  render(<SettingsPage />);
  expect(await screen.findByText(/普通 ZIP 备份未经加密/)).toBeTruthy();
  expect(screen.getByText(/不会自动上传或分享备份/)).toBeTruthy();
  // 主题为即选即存，不再保留与之冲突的冗余“保存设置”按钮；主题下拉带收窄最大宽度的专用样式类。
  expect(screen.queryByRole('button', { name: /保存设置/ })).toBeNull();
  const themeSelect = screen.getByLabelText('应用主题');
  expect(themeSelect.closest('.custom-select')?.classList.contains('settings-theme-select')).toBe(true);
  await pickSelectOption(themeSelect, '深色');
  expect(await screen.findByText('主题已保存。')).toBeTruthy();
  expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' });
  await userEvent.click(screen.getByRole('button', { name: /创建本地备份/ }));
  expect(settings.createBackup).toHaveBeenCalledOnce();
  expect(await screen.findByText(/备份已完成/)).toBeTruthy();
  expect(screen.getByText(/上次成功备份时间：2026/)).toBeTruthy();
});

it('shows safe errors and distinguishes cancellation from a restore', async () => {
  settings.createBackup.mockRejectedValueOnce(new Error('Error: 磁盘空间不足，请释放空间后重新备份。'));
  settings.restoreBackup.mockResolvedValueOnce(false);
  render(<SettingsPage />);
  await userEvent.click(await screen.findByRole('button', { name: /创建本地备份/ }));
  expect(await screen.findByText(/磁盘空间不足/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '从备份恢复' }));
  expect(await screen.findByText('已取消恢复。')).toBeTruthy();
});
