// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { DangerousActionConfirmation } from './dangerous-action-confirmation';

afterEach(cleanup);

const props = () => ({ open: true, title: '删除任务', objectName: '准备答辩材料', impact: '任务将进入已删除任务范围。', recoverability: 'recoverable' as const, recoveryText: '可通过当前任务页面的已删除任务范围恢复。', confirmLabel: '删除任务', onCancel: vi.fn(), onConfirm: vi.fn().mockResolvedValue(undefined), onCompleted: vi.fn() });

it('cancels without invoking the destructive action', async () => {
  const value = props(); render(<DangerousActionConfirmation {...value} />);
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(value.onCancel).toHaveBeenCalledOnce(); expect(value.onConfirm).not.toHaveBeenCalled();
});

it('submits only once while the confirmation is working', async () => {
  let resolveOperation!: () => void;
  const value = props(); value.onConfirm.mockImplementation(() => new Promise<void>((resolve) => { resolveOperation = resolve; })); render(<DangerousActionConfirmation {...value} />);
  const confirm = screen.getByRole('button', { name: '删除任务' });
  await userEvent.click(confirm); await userEvent.click(confirm);
  expect(value.onConfirm).toHaveBeenCalledOnce(); expect(screen.getByRole('button', { name: '正在处理…' })).toBeTruthy(); expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(true);
  resolveOperation();
  await screen.findByRole('button', { name: '删除任务' });
  expect(value.onCompleted).toHaveBeenCalledOnce();
});

it('keeps the context visible and allows retry after a failure', async () => {
  const value = props(); value.onConfirm.mockRejectedValueOnce(new Error('删除失败，请稍后重试。')).mockResolvedValueOnce(undefined); render(<DangerousActionConfirmation {...value} />);
  await userEvent.click(screen.getByRole('button', { name: '删除任务' }));
  expect(await screen.findByText('删除失败，请稍后重试。')).toBeTruthy(); expect(screen.getByText('准备答辩材料')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '删除任务' }));
  expect(value.onConfirm).toHaveBeenCalledTimes(2); expect(value.onCompleted).toHaveBeenCalledOnce();
});
