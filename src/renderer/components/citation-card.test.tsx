// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { CitationTrigger, type CitationCardData } from './citation-card';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const cardA: CitationCardData = { typeLabel: '文书', title: '交付说明', caseName: '甲案', locator: '第 1 段', excerpt: '约定 5 月 8 日交付。' };
const cardB: CitationCardData = { typeLabel: '证据', title: '转账回单', caseName: '乙案', locator: null, excerpt: '转账一笔。' };

function Demo({ resetKey = 0, onClickA }: { resetKey?: number; onClickA?: () => void }) {
  return <div>
    <CitationTrigger card={cardA} resetKey={resetKey} onActivate={onClickA ?? vi.fn()}><span>[S1]</span></CitationTrigger>
    <CitationTrigger card={cardB} resetKey={resetKey} onActivate={vi.fn()}><span>[S2]</span></CitationTrigger>
    <button type="button">外部按钮</button>
  </div>;
}

it('悬停约 150ms 才出现；聚焦立即出现且不抢焦点；移出未聚焦、失焦、外部点击和 Esc 关闭', async () => {
  vi.useFakeTimers();
  render(<Demo />);
  const first = screen.getByRole('button', { name: '[S1]' });
  const outsideButton = screen.getByRole('button', { name: '外部按钮' });
  act(() => { outsideButton.focus(); });
  // 焦点在外部（未保持在本按钮）时，悬停出现后移出应立即关闭。
  fireEvent.mouseEnter(first);
  act(() => { vi.advanceTimersByTime(149); });
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip.textContent).toContain('文书');
  expect(tooltip.textContent).toContain('交付说明');
  expect(tooltip.textContent).toContain('甲案 · 第 1 段');
  expect(tooltip.textContent).toContain('约定 5 月 8 日交付。');
  expect(tooltip.textContent).toContain('本次发送来源 · 点击打开原文');
  expect(first.getAttribute('aria-describedby')).toBe(tooltip.id);
  expect(document.activeElement).toBe(outsideButton);
  fireEvent.mouseLeave(first);
  expect(screen.queryByRole('tooltip')).toBeNull();

  act(() => { first.focus(); });
  expect(screen.getByRole('tooltip')).toBeTruthy();
  expect(document.activeElement).toBe(first);
  const windowKeydown = vi.fn();
  window.addEventListener('keydown', windowKeydown);
  fireEvent.keyDown(first, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(windowKeydown).not.toHaveBeenCalled();
  window.removeEventListener('keydown', windowKeydown);

  act(() => { outsideButton.focus(); });
  act(() => { first.focus(); });
  // 焦点仍在按钮时移出不关闭；失焦到外部才关闭。
  fireEvent.mouseLeave(first);
  expect(screen.getByRole('tooltip')).toBeTruthy();
  expect(document.activeElement).toBe(first);
  act(() => { outsideButton.focus(); });
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(document.activeElement).toBe(outsideButton);

  act(() => { first.focus(); });
  expect(screen.getByRole('tooltip')).toBeTruthy();
  fireEvent.pointerDown(outsideButton);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('同一时间只显示一张卡；点击引用只执行一次原操作并关闭；切会话/重建/卸载清理计时器与卡片', async () => {
  const onClickA = vi.fn();
  const { rerender, unmount } = render(<Demo onClickA={onClickA} />);
  const first = screen.getByRole('button', { name: '[S1]' });
  const second = screen.getByRole('button', { name: '[S2]' });
  act(() => { first.focus(); });
  expect(screen.getAllByRole('tooltip')).toHaveLength(1);
  act(() => { second.focus(); });
  const tooltips = screen.getAllByRole('tooltip');
  expect(tooltips).toHaveLength(1);
  expect(tooltips[0].textContent).toContain('转账回单');
  expect(tooltips[0].textContent).toContain('证据');

  rerender(<Demo resetKey={1} onClickA={onClickA} />);
  expect(screen.queryByRole('tooltip')).toBeNull();

  act(() => { first.focus(); });
  expect(screen.getByRole('tooltip')).toBeTruthy();
  await userEvent.click(first);
  expect(onClickA).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('tooltip')).toBeNull();

  // 悬停计时器未触发即卸载，不应再出现卡片或报错。
  vi.useFakeTimers();
  fireEvent.mouseEnter(first);
  unmount();
  act(() => { vi.advanceTimersByTime(300); });
  expect(screen.queryByRole('tooltip')).toBeNull();
});
