// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssistantRulesSettingsPanel } from './assistant-rules-settings';

const builtin = '# 内置规则\n所有事实必须标注来源。';
const custom = '# 我的规则\n金额与日期必须保留原文并标注来源。';
const assistant = { getRules: vi.fn(), saveRules: vi.fn(), resetRules: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  assistant.getRules.mockResolvedValue({ builtin, content: builtin, customized: false, updatedAt: null });
  assistant.saveRules.mockResolvedValue({ builtin, content: custom, customized: true, updatedAt: '2026-12-27T04:00:00.000Z' });
  assistant.resetRules.mockResolvedValue({ builtin, content: builtin, customized: false, updatedAt: null });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { assistant } });
});
afterEach(cleanup);

it('直接展示内置规则，可修改保存并二次确认后恢复内置规则', async () => {
  render(<AssistantRulesSettingsPanel />);
  const editor = await screen.findByLabelText('AI 小助理规则') as HTMLTextAreaElement;
  expect(editor.value).toBe(builtin);
  expect(screen.getByText('内置规则')).toBeTruthy();
  expect((screen.getByRole('button', { name: '保存规则' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '恢复内置规则' }) as HTMLButtonElement).disabled).toBe(true);

  fireEvent.change(editor, { target: { value: custom } });
  expect(screen.getByText(/有未保存的修改/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '保存规则' }));
  await waitFor(() => expect(assistant.saveRules).toHaveBeenCalledWith({ content: custom }));
  expect(await screen.findByText('自定义规则')).toBeTruthy();
  expect(screen.getByText(/规则已保存，下一次提问就会按新规则回答/)).toBeTruthy();
  expect(editor.value).toBe(custom);
  expect((screen.getByRole('button', { name: '保存规则' }) as HTMLButtonElement).disabled).toBe(true);

  await userEvent.click(screen.getByRole('button', { name: '恢复内置规则' }));
  expect(screen.getByText(/当前修改将丢失/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(assistant.resetRules).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: '恢复内置规则' }));
  await userEvent.click(screen.getByRole('button', { name: '确认恢复' }));
  await waitFor(() => expect(assistant.resetRules).toHaveBeenCalledOnce());
  await waitFor(() => expect(editor.value).toBe(builtin));
  expect(screen.getByText('内置规则')).toBeTruthy();
  expect(screen.getByText('已恢复为内置规则。')).toBeTruthy();
});

it('保存失败时保留用户输入并显示可读错误，未连接服务时不崩溃', async () => {
  assistant.saveRules.mockRejectedValueOnce(new Error("Error invoking remote method 'assistant:save-rules': Error: 规则内容太少，请至少保留 20 个字；如需还原，可点击“恢复内置规则”。"));
  render(<AssistantRulesSettingsPanel />);
  const editor = await screen.findByLabelText('AI 小助理规则') as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: '很短的规则' } });
  await userEvent.click(screen.getByRole('button', { name: '保存规则' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('规则内容太少');
  expect(editor.value).toBe('很短的规则');

  cleanup();
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: {} });
  render(<AssistantRulesSettingsPanel />);
  expect(await screen.findByRole('alert')).toBeTruthy();
});