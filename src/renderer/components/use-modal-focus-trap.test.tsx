// @vitest-environment jsdom
import React, { useRef } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useModalFocusTrap } from './use-modal-focus-trap';

afterEach(cleanup);

function Harness(): React.ReactElement {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(dialogRef);
  return <div>
    <button id="background-button">背景按钮</button>
    <div role="dialog" aria-modal="true" ref={dialogRef} tabIndex={-1}>
      <button id="dialog-first">第一个</button>
      <button id="dialog-last">最后一个</button>
    </div>
  </div>;
}

it('初始焦点落入浮层,并把背景标记为 inert', async () => {
  const view = render(<Harness />);
  await waitFor(() => expect(document.activeElement?.id).toBe('dialog-first'));
  expect(document.getElementById('background-button')?.hasAttribute('inert')).toBe(true);
  view.unmount();
});

it('Tab 在浮层末尾回绕到第一个,Shift+Tab 在开头回绕到最后一个', async () => {
  render(<Harness />);
  await waitFor(() => expect(document.activeElement?.id).toBe('dialog-first'));
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  const first = document.getElementById('dialog-first') as HTMLButtonElement;
  const last = document.getElementById('dialog-last') as HTMLButtonElement;

  last.focus();
  fireEvent.keyDown(dialog, { key: 'Tab' });
  expect(document.activeElement).toBe(first);

  first.focus();
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(last);
});

it('关闭浮层后解除背景 inert 并归还焦点', async () => {
  const trigger = document.createElement('button');
  document.body.appendChild(trigger);
  trigger.focus();
  const view = render(<Harness />);
  await waitFor(() => expect(document.activeElement?.id).toBe('dialog-first'));
  const background = document.getElementById('background-button') as HTMLButtonElement;
  expect(background.hasAttribute('inert')).toBe(true);
  view.unmount();
  expect(background.hasAttribute('inert')).toBe(false);
  expect(document.activeElement).toBe(trigger);
  trigger.remove();
});
