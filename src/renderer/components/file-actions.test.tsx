// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FileActions } from './file-actions';

afterEach(cleanup);
it.each(['documents', 'evidenceFiles'] as const)('handles busy, missing, cancellation and clipboard for %s', async kind => {
  const feedback = vi.fn();
  const open = vi.fn().mockRejectedValue(new Error('Error: 原文件或目标目录缺失，请检查存储或备份。'));
  const exportCopy = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('private'));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { [kind]: { open, exportCopy } } });
  render(<FileActions kind={kind} id="id" name="清单.txt" feedback={feedback} />);
  const button = screen.getByRole('button', { name: '打开只读副本' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
  await waitFor(() => expect(feedback).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('缺失') })));
  const save = screen.getByRole('button', { name: '导出副本' }) as HTMLButtonElement;
  fireEvent.click(save);
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(feedback).toHaveBeenCalledOnce();
  fireEvent.click(save);
  await waitFor(() => expect(feedback).toHaveBeenCalledWith({ kind: 'success', message: '已导出副本。' }));
  fireEvent.click(screen.getByRole('button', { name: '复制文件名' }));
  await waitFor(() => expect(feedback).toHaveBeenCalledWith({ kind: 'success', message: '已复制文件名。' }));
  expect(writeText).toHaveBeenCalledWith('清单.txt');
  fireEvent.click(screen.getByRole('button', { name: '复制文件名' }));
  await waitFor(() => expect(feedback).toHaveBeenLastCalledWith({ kind: 'error', message: '无法复制，请检查剪贴板权限。' }));
});
