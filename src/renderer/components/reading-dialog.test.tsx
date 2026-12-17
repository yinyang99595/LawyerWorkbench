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
  expect(screen.getByText('版本 ' + APPLICATION_VERSION + ' · 2026.12.17')).toBeTruthy();
  expect(screen.getByText('有了新版，工作台会告诉你')).toBeTruthy();
  expect(screen.getByText(/工作台不会自行下载/)).toBeTruthy();
  expect(screen.getByText(/历史版本 · 0.1.1/)).toBeTruthy();
  fireEvent.click(screen.getByText('我知道了'));
  expect(close).toHaveBeenCalledOnce();
});
