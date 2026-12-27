// @vitest-environment jsdom
import React, { useEffect, useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { UnsavedChangesProvider, useDirtyRegistration, useDirtySnapshot, useUnsavedChangesNavigation } from './unsaved-changes-guard';

function Editor({ id, saving = false }: { id: string; saving?: boolean }): React.ReactElement {
  const [value, setValue] = useState('原始内容');
  const { dirty, markClean, restoreBaseline } = useDirtySnapshot({ value });
  useDirtyRegistration({ id, dirty, saving, onDiscard: () => setValue(restoreBaseline().value) });
  return <><input aria-label="草稿内容" value={value} onChange={(event) => setValue(event.target.value)} /><button type="button" onClick={() => markClean({ value })}>保存草稿</button></>;
}

function Harness({ id = 'editor', saving = false }: { id?: string; saving?: boolean }): React.ReactElement {
  const [view, setView] = useState('编辑');
  const { requestNavigation } = useUnsavedChangesNavigation();
  return <><Editor id={id} saving={saving} /><button type="button" onClick={() => requestNavigation(() => setView('列表'))}>返回列表</button><p>{view}</p></>;
}

afterEach(cleanup);

it('only prompts after an actual change and clears dirty when the original value is restored', async () => {
  render(<UnsavedChangesProvider><Harness /></UnsavedChangesProvider>);
  const input = screen.getByLabelText('草稿内容');
  await userEvent.clear(input);
  await userEvent.type(input, '临时修改');
  await userEvent.clear(input);
  await userEvent.type(input, '原始内容');
  await userEvent.click(screen.getByRole('button', { name: '返回列表' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('列表')).toBeTruthy();
});

it('keeps input when continuing and discards it only after explicit confirmation', async () => {
  render(<UnsavedChangesProvider><Harness /></UnsavedChangesProvider>);
  const input = screen.getByLabelText('草稿内容');
  await userEvent.clear(input);
  await userEvent.type(input, '未保存内容');
  await userEvent.click(screen.getByRole('button', { name: '返回列表' }));
  await userEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect((input as HTMLInputElement).value).toBe('未保存内容');
  await userEvent.click(screen.getByRole('button', { name: '返回列表' }));
  await userEvent.click(screen.getByRole('button', { name: '放弃修改' }));
  expect(screen.getByText('列表')).toBeTruthy();
});

it('does not allow discarding while the registered editor is saving', async () => {
  render(<UnsavedChangesProvider><Harness saving /></UnsavedChangesProvider>);
  await userEvent.type(screen.getByLabelText('草稿内容'), 'X');
  await userEvent.click(screen.getByRole('button', { name: '返回列表' }));
  expect((screen.getByRole('button', { name: '放弃修改' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('编辑')).toBeTruthy();
});

it('responds with the current aggregated close state and removes its listener on unmount', async () => {
  const respondToClose = vi.fn();
  const removeListener = vi.fn();
  let listener: ((request: { requestId: number }) => void) | undefined;
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { system: { onCloseRequested: vi.fn((nextListener) => { listener = nextListener; return removeListener; }), respondToClose } } });
  const view = render(<UnsavedChangesProvider><Harness /></UnsavedChangesProvider>);
  listener?.({ requestId: 1 });
  expect(respondToClose).toHaveBeenLastCalledWith(1, 'clean');
  await userEvent.type(screen.getByLabelText('草稿内容'), 'X');
  listener?.({ requestId: 2 });
  expect(respondToClose).toHaveBeenLastCalledWith(2, 'dirty');
  view.unmount();
  expect(removeListener).toHaveBeenCalledOnce();
});

it('reports saving ahead of dirty when multiple editors are registered', async () => {
  const respondToClose = vi.fn();
  let listener: ((request: { requestId: number }) => void) | undefined;
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { system: { onCloseRequested: vi.fn((nextListener) => { listener = nextListener; return vi.fn(); }), respondToClose } } });
  render(<UnsavedChangesProvider><><Harness id="first" /><Harness id="second" saving /></></UnsavedChangesProvider>);
  await userEvent.type(screen.getAllByLabelText('草稿内容')[0], 'X');
  await userEvent.type(screen.getAllByLabelText('草稿内容')[1], 'Y');
  listener?.({ requestId: 3 });
  expect(respondToClose).toHaveBeenLastCalledWith(3, 'saving');
});

it('waits for registered close flushes before answering and blocks silent close when a flush fails', async () => {
  const respondToClose = vi.fn();
  let listener: ((request: { requestId: number }) => void) | undefined;
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, value: { system: { onCloseRequested: vi.fn((nextListener) => { listener = nextListener; return vi.fn(); }), respondToClose } } });
  let finishFlush: () => void = () => undefined;
  let markStarted: () => void = () => undefined;
  const flushStarted = new Promise<void>((resolve) => { markStarted = resolve; });
  let shouldFail = false;
  function FlushHarness(): React.ReactElement {
    const { registerCloseFlush } = useUnsavedChangesNavigation();
    useEffect(() => registerCloseFlush(() => { markStarted(); return new Promise<void>((resolve, reject) => { finishFlush = () => (shouldFail ? reject(new Error('disk')) : resolve()); }); }), [registerCloseFlush]);
    return <></>;
  }
  render(<UnsavedChangesProvider><FlushHarness /></UnsavedChangesProvider>);
  listener?.({ requestId: 4 });
  await flushStarted;
  expect(respondToClose).not.toHaveBeenCalled();
  finishFlush();
  await vi.waitFor(() => expect(respondToClose).toHaveBeenLastCalledWith(4, 'clean'));

  shouldFail = true;
  listener?.({ requestId: 5 });
  await Promise.resolve();
  expect(respondToClose).toHaveBeenCalledTimes(1);
  finishFlush();
  await vi.waitFor(() => expect(respondToClose).toHaveBeenLastCalledWith(5, 'dirty'));
});
