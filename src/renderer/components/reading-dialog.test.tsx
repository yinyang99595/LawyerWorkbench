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
  expect(APPLICATION_VERSION).toBe('0.3.1');
  expect(screen.getByText('版本 ' + APPLICATION_VERSION + ' · 2027.01.02')).toBeTruthy();
  expect(screen.getByText('液态玻璃界面、液态金属标题与图片附件')).toBeTruthy();
  expect(screen.getByText(/打开时右侧玻璃面板从窗口右缘平滑抽出/)).toBeTruthy();
  expect(screen.getByText(/收起一半再打开会从当前位置平滑反向/)).toBeTruthy();
  expect(screen.getByText(/带图发送前会弹出一次外发确认/)).toBeTruthy();
  expect(screen.getByText(/历史记录只显示“本次附 N 张图片”/)).toBeTruthy();
  expect(screen.getByText(/上下文设置收成一行/)).toBeTruthy();
  expect(screen.getByText(/顶栏搜索胶囊可点击或按 Ctrl\+K 展开并聚焦/)).toBeTruthy();
  expect(screen.getByText(/设置 → 外观新增“标题材质”/)).toBeTruthy();
  expect(screen.getByText(/系统要求减少透明度、增强对比度或强制颜色时/)).toBeTruthy();
  expect(screen.getByText(/历史版本 · 0\.3\.0/)).toBeTruthy();
  expect(screen.getByText(/七家 AI 厂商统一管理/)).toBeTruthy();
  expect(screen.getByText(/流式回答只在你停留在底部附近时跟随/)).toBeTruthy();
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
