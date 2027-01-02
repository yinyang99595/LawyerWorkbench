// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QuickMenu } from './quick-menu';
import { useShortcuts } from './use-shortcuts';

afterEach(cleanup);

function Harness({ create }: { create(action: string): void }) {
  useShortcuts({ create: () => undefined, back: () => undefined, search: () => undefined });
  return <><QuickMenu create={create} /><button type="button">外部按钮</button></>;
}

it('QuickMenu：方向键进入/移动、局部 Esc 只关一次并返还焦点（不被全局 Esc 再次触发）、外部点击/Tab 失焦关闭', async () => {
  const create = vi.fn();
  render(<Harness create={create} />);
  const trigger = screen.getByRole('button', { name: /快速新建/ });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const options = await screen.findAllByRole('button', { name: /^新建/ });
  expect(options.length).toBeGreaterThan(0);
  expect(document.activeElement).toBe(options[0]);
  fireEvent.keyDown(options[0], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(options[1]);
  fireEvent.keyDown(options[1], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(options[2]);
  fireEvent.keyDown(options[2], { key: 'End' });
  expect(document.activeElement).toBe(options[options.length - 1]);
  fireEvent.keyDown(options[options.length - 1], { key: 'Home' });
  expect(document.activeElement).toBe(options[0]);

  // 局部 Esc 先于全局 use-shortcuts；不触发 create，不把菜单重新打开。
  fireEvent.keyDown(options[1], { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('button', { name: /^新建/ })).toBeNull());
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(create).not.toHaveBeenCalled();

  // 点击外部关闭。
  fireEvent.click(trigger);
  await screen.findAllByRole('button', { name: /新建/ });
  fireEvent.pointerDown(document.body);
  await waitFor(() => expect(screen.queryByRole('button', { name: /^新建/ })).toBeNull());
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  // Tab 键关闭并让浏览器按自然顺序移走焦点；失焦到外部元素同样关闭。
  fireEvent.click(trigger);
  const item = (await screen.findAllByRole('button', { name: /^新建/ }))[0];
  item.focus();
  fireEvent.keyDown(item, { key: 'Tab' });
  await waitFor(() => expect(screen.queryByRole('button', { name: /^新建/ })).toBeNull());
  fireEvent.click(trigger);
  const item2 = (await screen.findAllByRole('button', { name: /^新建/ }))[0];
  const outside = screen.getByRole('button', { name: '外部按钮' });
  outside.focus();
  fireEvent.blur(item2, { relatedTarget: outside });
  await waitFor(() => expect(screen.queryByRole('button', { name: /^新建/ })).toBeNull());
  expect(document.activeElement).toBe(outside);
  expect(document.activeElement).not.toBe(document.body);
});
