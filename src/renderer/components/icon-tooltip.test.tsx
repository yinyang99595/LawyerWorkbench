// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { IconTooltipButton } from './icon-tooltip';

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({})
  } as DOMRect;
}

function mockRects(map: Record<string, DOMRect>, cardRect = rect(0, 0, 80, 24)): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('icon-tooltip-card')) return cardRect;
    if (this.classList.contains('icon-tooltip-anchor')) {
      const trigger = this.firstElementChild;
      if (trigger && trigger.id && map[trigger.id]) return map[trigger.id];
    }
    return rect(0, 0, 0, 0);
  });
}

function keyboardFocus(element: HTMLElement): void {
  fireEvent.keyDown(document.body, { key: 'Tab' });
  fireEvent.focus(element);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('shows the tooltip after ~500ms hover, links role=tooltip and aria-describedby, has no native title and is not inside the button', () => {
  vi.useFakeTimers();
  render(<IconTooltipButton id="btn" label="删除文书" onClick={() => undefined}><span aria-hidden="true">x</span></IconTooltipButton>);
  const button = screen.getByRole('button', { name: '删除文书' });
  expect(button.getAttribute('title')).toBeNull();

  fireEvent.mouseEnter(button);
  act(() => { vi.advanceTimersByTime(499); });
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip.textContent).toBe('删除文书');
  expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
  expect(tooltip.closest('button')).toBeNull();
  expect(tooltip.parentElement?.classList.contains('icon-tooltip-anchor')).toBe(true);
  expect(tooltip.closest('[aria-live]')).toBeNull();
  expect(tooltip.className).toContain('icon-tooltip-card');

  fireEvent.mouseLeave(button);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('closes a hover-opened tooltip on mouseleave even when the button already holds focus', () => {
  vi.useFakeTimers();
  render(<IconTooltipButton id="btn" label="切换到浅色主题" onClick={() => undefined}><span aria-hidden="true">x</span></IconTooltipButton>);
  const button = screen.getByRole('button', { name: '切换到浅色主题' });
  fireEvent.pointerDown(document.body);
  act(() => { button.focus(); });
  expect(document.activeElement).toBe(button);
  expect(screen.queryByRole('tooltip')).toBeNull();

  fireEvent.mouseEnter(button);
  act(() => { vi.advanceTimersByTime(500); });
  expect(screen.getByRole('tooltip').textContent).toBe('切换到浅色主题');
  fireEvent.mouseLeave(button);
  expect(document.activeElement).toBe(button);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('opens immediately on keyboard focus and closes on blur', () => {
  render(<IconTooltipButton id="btn" label="设置" onClick={() => undefined}><span aria-hidden="true">x</span></IconTooltipButton>);
  const button = screen.getByRole('button', { name: '设置' });
  keyboardFocus(button);
  expect(screen.getByRole('tooltip').textContent).toBe('设置');
  fireEvent.blur(button);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('closes on Escape without closing the outer dialog or drawer', () => {
  const outerKeyDown = vi.fn();
  render(
    <div role="dialog" aria-label="外层" onKeyDown={outerKeyDown}>
      <IconTooltipButton id="btn" label="关闭案件摘要" onClick={() => undefined}><span aria-hidden="true">x</span></IconTooltipButton>
    </div>
  );
  const button = screen.getByRole('button', { name: '关闭案件摘要' });
  keyboardFocus(button);
  expect(screen.getByRole('tooltip')).toBeTruthy();
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(outerKeyDown).not.toHaveBeenCalled();

  // 提示已关闭时 Esc 正常传递给外层对话框。
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(outerKeyDown).toHaveBeenCalledTimes(1);
});

it('closes on outside click, click on the trigger, and keeps only one tooltip open at a time', () => {
  const onA = vi.fn();
  render(
    <div>
      <IconTooltipButton id="a" label="上移" onClick={onA}><span aria-hidden="true">a</span></IconTooltipButton>
      <IconTooltipButton id="b" label="下移" onClick={() => undefined}><span aria-hidden="true">b</span></IconTooltipButton>
      <p data-testid="outside">外部</p>
    </div>
  );
  const a = screen.getByRole('button', { name: '上移' });
  const b = screen.getByRole('button', { name: '下移' });
  keyboardFocus(a);
  expect(screen.getAllByRole('tooltip')).toHaveLength(1);
  keyboardFocus(b);
  const tooltips = screen.getAllByRole('tooltip');
  expect(tooltips).toHaveLength(1);
  expect(tooltips[0].textContent).toBe('下移');
  expect(a.getAttribute('aria-describedby')).toBeNull();
  expect(b.getAttribute('aria-describedby')).toBe(tooltips[0].id);

  fireEvent.pointerDown(screen.getByTestId('outside'));
  expect(screen.queryByRole('tooltip')).toBeNull();

  // 点击触发器不被阻断，且点击后提示立即关闭。
  keyboardFocus(a);
  expect(screen.getByRole('tooltip').textContent).toBe('上移');
  fireEvent.click(a);
  expect(onA).toHaveBeenCalledOnce();
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('clamps within the viewport and flips above a trigger near the bottom edge', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 300 });
  mockRects({ edge: rect(390, 280, 20, 16) });
  render(<IconTooltipButton id="edge" label="关闭专注阅读" onClick={() => undefined}><span aria-hidden="true">x</span></IconTooltipButton>);
  const button = screen.getByRole('button', { name: '关闭专注阅读' });
  keyboardFocus(button);
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip.getAttribute('data-placement')).toBe('top');
  expect(tooltip.style.left).toBe(`${400 - 80 - 8}px`);
  expect(tooltip.style.top).toBe(`${280 - 6 - 24}px`);
  expect(tooltip.style.visibility).toBe('visible');
});

it('clears the hover timer on unmount so a pending tooltip never appears', () => {
  vi.useFakeTimers();
  const view = render(<IconTooltipButton id="btn" label="收起快捷记录" onClick={() => undefined}><span aria-hidden="true">x</span></IconTooltipButton>);
  fireEvent.mouseEnter(screen.getByRole('button', { name: '收起快捷记录' }));
  view.unmount();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('uses the short tooltip text when provided while keeping the full accessible label', () => {
  render(<IconTooltipButton id="btn" label="专注阅读：庭审笔记" tooltip="专注阅读" onClick={() => undefined}><span aria-hidden="true">x</span></IconTooltipButton>);
  const button = screen.getByRole('button', { name: '专注阅读：庭审笔记' });
  keyboardFocus(button);
  expect(screen.getByRole('tooltip').textContent).toBe('专注阅读');
});
