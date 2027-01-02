// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AI_PROVIDER_PROFILES, type AiConfigView, type AiProviderId, type AiProviderView } from '../../shared/ai';
import { AiSettingsPanel, DeepSeekSettingsPanel } from './ai-settings-panel';

function providerView(id: AiProviderId, overrides: Partial<AiProviderView> = {}): AiProviderView {
  const profile = AI_PROVIDER_PROFILES.find((item) => item.id === id)!;
  return {
    id,
    displayName: profile.displayName,
    baseUrl: profile.baseUrl,
    defaultBaseUrl: profile.baseUrl,
    model: profile.defaultModel,
    defaultModel: profile.defaultModel,
    models: profile.models,
    configured: false,
    docsUrl: profile.docsUrl,
    docsVerifiedOn: profile.docsVerifiedOn,
    protocol: profile.protocol,
    ...overrides
  };
}

function configView(activeProvider: AiProviderId = 'deepseek', configured: Partial<Record<AiProviderId, boolean>> = {}): AiConfigView {
  const providers = AI_PROVIDER_PROFILES.map((profile) => providerView(profile.id, { configured: Boolean(configured[profile.id]) }));
  const active = providers.find((item) => item.id === activeProvider)!;
  return {
    version: 2,
    activeProvider,
    activeProviderLabel: active.displayName,
    providers,
    secureStorageAvailable: true,
    provider: active.id,
    displayName: active.displayName,
    baseUrl: active.baseUrl,
    defaultBaseUrl: active.defaultBaseUrl,
    model: active.model,
    models: active.models,
    configured: active.configured,
    docsUrl: active.docsUrl,
    docsVerifiedOn: active.docsVerifiedOn
  };
}

let current: AiConfigView;
const ai = { getConfig: vi.fn(), saveConfig: vi.fn(), testConnection: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  current = configView('deepseek');
  ai.getConfig.mockImplementation(async () => current);
  ai.saveConfig.mockImplementation(async (input: { provider?: AiProviderId; baseUrl: string; model: string; apiKey: string }) => {
    const provider = input.provider ?? 'deepseek';
    const next = configView(provider, { [provider]: true });
    next.providers = next.providers.map((item) => item.id === provider ? { ...item, baseUrl: input.baseUrl, model: input.model, configured: true } : item);
    current = next;
    return next;
  });
  ai.testConnection.mockResolvedValue({ ok: false, provider: 'deepseek', category: 'balance', message: 'DeepSeek 账户余额不足（余额问题）。请充值后重试。' });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { ai } });
});
afterEach(cleanup);

it('只有一个统一 AI 接入面板，厂商选项均为已完成适配的厂商，保存后只显示已配置且不回显 Key', async () => {
  const setItem = vi.spyOn(Storage.prototype, 'setItem');
  const { container } = render(<AiSettingsPanel />);
  expect(DeepSeekSettingsPanel).toBe(AiSettingsPanel);
  const urlInput = await screen.findByLabelText('DeepSeek API 地址') as HTMLInputElement;
  expect(urlInput.value).toBe('https://api.deepseek.com');
  expect(container.querySelectorAll('[data-ai-settings]').length).toBe(1);
  const keyInput = screen.getByLabelText('DeepSeek API Key') as HTMLInputElement;
  expect(keyInput.type).toBe('password');
  expect(keyInput.value).toBe('');
  expect(screen.getByText('未配置')).toBeTruthy();
  expect(screen.getByText('当前生效：')).toBeTruthy();

  await userEvent.click(screen.getByRole('combobox', { name: 'AI 厂商' }));
  const options = screen.getAllByRole('option').map((item) => item.textContent);
  expect(options).toEqual(['DeepSeek', 'OpenAI', 'Anthropic Claude', 'Google Gemini', '通义千问', 'Kimi', '智谱 GLM']);
  await userEvent.click(screen.getByRole('option', { name: 'DeepSeek' }));

  await userEvent.type(keyInput, 'sk-user-own-key-xyz');
  await userEvent.click(screen.getByRole('button', { name: '显示 API Key' }));
  expect((screen.getByLabelText('DeepSeek API Key') as HTMLInputElement).type).toBe('text');
  await userEvent.click(screen.getByRole('combobox', { name: 'DeepSeek 模型' }));
  await userEvent.click(screen.getByRole('option', { name: /deepseek-v4-pro/ }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(ai.saveConfig).toHaveBeenCalledWith({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-pro', apiKey: 'sk-user-own-key-xyz' }));
  await waitFor(() => expect(screen.getByText('已配置')).toBeTruthy());
  expect((screen.getByLabelText('DeepSeek API Key') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('DeepSeek API Key') as HTMLInputElement).type).toBe('password');
  expect(document.body.textContent).not.toContain('sk-user-own-key-xyz');
  expect(screen.getByText(/已保存/)).toBeTruthy();
  expect(setItem).not.toHaveBeenCalled();
  setItem.mockRestore();
});

it('测试连接区分余额问题，修改输入后清除旧测试结果，并说明不发案件内容', async () => {
  render(<AiSettingsPanel />);
  const keyInput = await screen.findByLabelText('DeepSeek API Key');
  await userEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await waitFor(() => expect(ai.testConnection).toHaveBeenCalledWith({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: '' }));
  const message = await screen.findByText(/余额不足/);
  expect(message.getAttribute('data-test-category')).toBe('balance');
  expect(message.getAttribute('data-test-provider')).toBe('deepseek');
  expect(message.getAttribute('role')).toBe('alert');
  expect(screen.getByText(/测试只发送固定短文本/)).toBeTruthy();
  await userEvent.type(keyInput, 'x');
  expect(screen.queryByText(/余额不足/)).toBeNull();
});

it('切换厂商加载其默认配置，不串用 Key 或测试结果；切回保留已输入未保存草稿，当前生效厂商保持到保存成功', async () => {
  current = configView('deepseek', { deepseek: true });
  ai.testConnection.mockImplementation(async (input: { provider: AiProviderId }) => ({
    ok: false,
    provider: input.provider,
    category: 'network',
    message: `${input.provider} 连接失败，请稍后重试。`
  }));
  render(<AiSettingsPanel />);
  const keyInput = await screen.findByLabelText('DeepSeek API Key') as HTMLInputElement;
  await userEvent.type(keyInput, 'sk-deepseek-draft');
  await userEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await screen.findByText(/deepseek 连接失败/);

  await userEvent.click(screen.getByRole('combobox', { name: 'AI 厂商' }));
  await userEvent.click(screen.getByRole('option', { name: '通义千问' }));
  await waitFor(() => expect(screen.getByLabelText('通义千问 API 地址')).toBeTruthy());
  expect((screen.getByLabelText('通义千问 API 地址') as HTMLInputElement).value).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1');
  expect((screen.getByLabelText('通义千问 API Key') as HTMLInputElement).value).toBe('');
  expect(screen.getByText(/正在编辑：通义千问（尚未生效）/)).toBeTruthy();
  expect(screen.getByText(/当前生效：/).textContent).toContain('DeepSeek');
  expect(screen.queryByText(/deepseek 连接失败/)).toBeNull();
  expect(document.body.textContent).not.toContain('sk-deepseek-draft');

  await userEvent.type(screen.getByLabelText('通义千问 API Key'), 'sk-qwen-draft');
  await userEvent.click(screen.getByRole('button', { name: '测试连接' }));
  await waitFor(() => expect(ai.testConnection).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'qwen', apiKey: 'sk-qwen-draft', model: 'qwen3.8-flash' })));

  // 切回 DeepSeek：本次会话未保存草稿仍在，但测试结果已清空且生效厂商未变。
  await userEvent.click(screen.getByRole('combobox', { name: 'AI 厂商' }));
  await userEvent.click(screen.getByRole('option', { name: 'DeepSeek' }));
  await waitFor(() => expect((screen.getByLabelText('DeepSeek API Key') as HTMLInputElement).value).toBe('sk-deepseek-draft'));
  expect(screen.queryByText(/连接失败/)).toBeNull();
  expect(screen.getByText(/当前生效：/).textContent).toContain('DeepSeek');

  // 再次切到通义千问并保存：此时才切换当前生效厂商。
  await userEvent.click(screen.getByRole('combobox', { name: 'AI 厂商' }));
  await userEvent.click(screen.getByRole('option', { name: '通义千问' }));
  await waitFor(() => expect((screen.getByLabelText('通义千问 API Key') as HTMLInputElement).value).toBe('sk-qwen-draft'));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(ai.saveConfig).toHaveBeenCalledWith({ provider: 'qwen', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3.8-flash', apiKey: 'sk-qwen-draft' }));
  await waitFor(() => expect(screen.getByText(/当前生效：/).textContent).toContain('通义千问'));
  expect(screen.getByText(/已保存/)).toBeTruthy();
});

it('支持选择核实过的模型和自定义模型 ID', async () => {
  render(<AiSettingsPanel />);
  await screen.findByLabelText('DeepSeek API Key');
  await userEvent.click(screen.getByRole('combobox', { name: 'DeepSeek 模型' }));
  await userEvent.click(screen.getByRole('option', { name: '自定义模型 ID…' }));
  const custom = await screen.findByLabelText('DeepSeek 自定义模型 ID') as HTMLInputElement;
  expect(custom.value).toBe('deepseek-flash');
  await userEvent.clear(custom);
  await userEvent.type(custom, 'my-custom-model');
  await userEvent.type(screen.getByLabelText('DeepSeek API Key'), 'sk-x');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(ai.saveConfig).toHaveBeenCalledWith(expect.objectContaining({ provider: 'deepseek', model: 'my-custom-model' })));
});
