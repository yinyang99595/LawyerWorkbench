// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeepSeekSettingsPanel } from './deepseek-settings-panel';

const configView = {
  provider: 'deepseek' as const,
  baseUrl: 'https://api.deepseek.com',
  defaultBaseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash' as const,
  models: [{ value: 'deepseek-flash' as const, label: 'deepseek-flash（快速，推荐）' }, { value: 'deepseek-v4-pro' as const, label: 'deepseek-v4-pro（更强，较慢）' }],
  configured: false,
  secureStorageAvailable: true,
  docsVerifiedOn: '2026-12-27'
};
const ai = { getConfig: vi.fn(), saveConfig: vi.fn(), testConnection: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  ai.getConfig.mockResolvedValue(configView);
  ai.saveConfig.mockResolvedValue({ ...configView, configured: true, model: 'deepseek-v4-pro' });
  ai.testConnection.mockResolvedValue({ ok: false, category: 'balance', message: 'DeepSeek 账户余额不足（余额问题）。请充值后重试。' });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { ai } });
});
afterEach(cleanup);

it('预填官方地址，保存一次用户 Key 后只显示已配置，且可切换明文查看', async () => {
  render(<DeepSeekSettingsPanel />);
  const urlInput = await screen.findByLabelText('DeepSeek API 地址') as HTMLInputElement;
  expect(urlInput.value).toBe('https://api.deepseek.com');
  const keyInput = screen.getByLabelText('DeepSeek API Key') as HTMLInputElement;
  expect(keyInput.type).toBe('password');
  expect(keyInput.value).toBe('');
  expect(screen.getByText('未配置')).toBeTruthy();
  await userEvent.type(keyInput, 'sk-user-own-key-xyz');
  await userEvent.click(screen.getByRole('button', { name: '显示 API Key' }));
  expect((screen.getByLabelText('DeepSeek API Key') as HTMLInputElement).type).toBe('text');
  await userEvent.click(screen.getByRole('combobox', { name: 'DeepSeek 模型' }));
  await userEvent.click(screen.getByRole('option', { name: /deepseek-v4-pro/ }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(ai.saveConfig).toHaveBeenCalledWith({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-pro', apiKey: 'sk-user-own-key-xyz' }));
  await waitFor(() => expect(screen.getByText('已配置')).toBeTruthy());
  expect((screen.getByLabelText('DeepSeek API Key') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('DeepSeek API Key') as HTMLInputElement).type).toBe('password');
  expect(document.body.textContent).not.toContain('sk-user-own-key-xyz');
  expect(screen.getByText(/已保存/)).toBeTruthy();
});

it('测试连接区分余额问题，修改输入后清除旧测试结果，并说明不发案件内容', async () => {
  render(<DeepSeekSettingsPanel />);
  const keyInput = await screen.findByLabelText('DeepSeek API Key');
  await userEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await waitFor(() => expect(ai.testConnection).toHaveBeenCalledWith({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: '' }));
  const message = await screen.findByText(/余额不足/);
  expect(message.getAttribute('data-test-category')).toBe('balance');
  expect(message.getAttribute('role')).toBe('alert');
  expect(screen.getByText(/测试只发送一句固定短文本/)).toBeTruthy();
  await userEvent.type(keyInput, 'x');
  expect(screen.queryByText(/余额不足/)).toBeNull();
});