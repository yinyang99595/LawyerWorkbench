// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InlineField } from './inline-field';

beforeEach(() => {
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('非编辑态显示当前值,点击进入编辑并载入原值', async () => {
  const onSave = vi.fn(async () => undefined);
  render(<InlineField label="法院" value="北京市第一中级人民法院" onSave={onSave} />);
  const display = screen.getByRole('button', { name: '编辑法院' });
  expect(display.textContent).toContain('北京市第一中级人民法院');
  await userEvent.click(display);
  const input = screen.getByLabelText('编辑法院') as HTMLInputElement;
  expect(input.value).toBe('北京市第一中级人民法院');
});

it('修改后进入"待修改"状态', async () => {
  const onSave = vi.fn(async () => undefined);
  render(<InlineField label="法院" value="原法院" onSave={onSave} />);
  await userEvent.click(screen.getByRole('button', { name: '编辑法院' }));
  const input = screen.getByLabelText('编辑法院') as HTMLInputElement;
  await userEvent.clear(input);
  await userEvent.type(input, '新法院');
  expect(screen.getByText('待修改')).toBeTruthy();
});

it('保存中禁用连点,并显示内置旋转指示器', async () => {
  let release: () => void = () => undefined;
  const onSave = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  render(<InlineField label="法院" value="原法院" onSave={onSave} />);
  await userEvent.click(screen.getByRole('button', { name: '编辑法院' }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  expect((await screen.findAllByText('正在保存…')).length).toBeGreaterThan(0);
  const saveButton = screen.getByRole('button', { name: /正在保存/ });
  expect((saveButton as HTMLButtonElement).disabled).toBe(true);
  expect(document.querySelector('.spinner')).toBeTruthy();
  await act(async () => { release(); });
});

it('保存成功后显示"已保存"状态', async () => {
  const onSave = vi.fn(async () => undefined);
  render(<InlineField label="法院" value="原法院" onSave={onSave} />);
  await userEvent.click(screen.getByRole('button', { name: '编辑法院' }));
  const input = screen.getByLabelText('编辑法院') as HTMLInputElement;
  await userEvent.clear(input);
  await userEvent.type(input, '新法院');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByText('已保存')).toBeTruthy();
  expect(onSave).toHaveBeenCalledWith('新法院');
});

it('保存失败时保留输入内容,给出可操作原因并支持一键重试', async () => {
  const onSave = vi.fn(async () => { throw new Error('保存失败,输入内容已保留。'); });
  render(<InlineField label="法院" value="原法院" onSave={onSave} />);
  await userEvent.click(screen.getByRole('button', { name: '编辑法院' }));
  const input = screen.getByLabelText('编辑法院') as HTMLInputElement;
  await userEvent.clear(input);
  await userEvent.type(input, '新法院');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('保存失败');
  // 失败后输入内容仍在,不丢失用户已输入的文字。
  expect((screen.getByLabelText('编辑法院') as HTMLInputElement).value).toBe('新法院');
  await userEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
});

it('写入成功但刷新失败时进入"已保存,刷新失败"状态', async () => {
  const onSave = vi.fn(async () => undefined);
  const refresh = vi.fn(async () => { throw new Error('refresh failed'); });
  render(<InlineField label="法院" value="原法院" onSave={onSave} refresh={refresh} />);
  await userEvent.click(screen.getByRole('button', { name: '编辑法院' }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByText('已保存,刷新失败')).toBeTruthy();
  // 写入已经成功,值仍然呈现,只是刷新失败。
  expect(screen.getByRole('button', { name: '编辑法院' }).textContent).toContain('原法院');
});
