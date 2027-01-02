// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReadingDialog } from './reading-dialog';
import { APPLICATION_VERSION } from '../../shared/application-identity';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(cleanup);

it('keeps the complete author text, punctuation and line breaks', () => {
  const close = vi.fn();
  render(<ReadingDialog kind="greeting" close={close} />);
  const dialog = screen.getByRole('dialog');
  expect(Array.from(dialog.querySelectorAll('article > *'), node => node.textContent)).toEqual([
    '送给所有使用本工作台的用户们',
    '“愿我的静胜过我内心的躁动\n愿我的德胜过我的蠢\n愿我的仁慈胜过我的怒火”',
    '记得做自己喜欢的事\n祝大家天天开心', 'Yang\n2026.12.17'
  ]);
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(close).toHaveBeenCalledOnce();
});

it('includes the current version and separate history', () => {
  const close = vi.fn();
  render(<ReadingDialog kind="notice" close={close} />);
  expect(APPLICATION_VERSION).toBe('0.3.0');
  expect(screen.getByText('版本 ' + APPLICATION_VERSION + ' · 2026.12.31')).toBeTruthy();
  expect(screen.getByText('更多 AI 厂商，更稳的引用与阅读')).toBeTruthy();
  expect(screen.getByText(/七家 AI 厂商统一管理/)).toBeTruthy();
  expect(screen.getByText(/旧版已保存的 DeepSeek Key 升级后继续保留/)).toBeTruthy();
  expect(screen.getByText(/流式回答只在你停留在底部附近时跟随/)).toBeTruthy();
  expect(screen.getByText(/只展示来源原文，不做“已核实”判断/)).toBeTruthy();
  expect(screen.getByText(/案件摘要关闭后重开保留原来的滚动位置/)).toBeTruthy();
  expect(screen.getByText(/搜索输入停顿约 200ms 后再查询/)).toBeTruthy();
  expect(screen.getByText(/案件表格支持 Shift 连选与表头半选/)).toBeTruthy();
  expect(screen.getByText(/连续完成待办保留最近 5 条撤销入口/)).toBeTruthy();
  expect(screen.getByText(/5 类瞬态菜单启用克制的半透明模糊/)).toBeTruthy();
  expect(screen.getByText(/AI 抽屉打开时轻微滑入 \/ 淡入/)).toBeTruthy();
  expect(screen.getByText(/无文字图标按钮在约 0.5 秒悬停或键盘聚焦时显示说明标签/)).toBeTruthy();
  expect(screen.getByText(/历史版本 · 0\.2\.9/)).toBeTruthy();
  expect(screen.getByText(/少一步确认，直接回答/)).toBeTruthy();
  expect(screen.getByText(/历史版本 · 0.2.8/)).toBeTruthy();
  expect(screen.getByText(/历史版本 · 0.2.7/)).toBeTruthy();
  expect(screen.getByText(/历史版本 · 0.2.6/)).toBeTruthy();
  expect(screen.getByText(/历史版本 · 0.1.1/)).toBeTruthy();
  expect(screen.getByText(/历史版本 · 0.1.0/)).toBeTruthy();
  expect(screen.getByText('我知道了')).toBeTruthy();
  fireEvent.click(screen.getByText('我知道了'));
  expect(close).toHaveBeenCalledOnce();
});
