// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useShortcuts } from './use-shortcuts';
import { UnsavedChangesProvider, useDirtyRegistration, useUnsavedChangesNavigation } from './unsaved-changes-guard';

afterEach(cleanup);
function Editor({ action, dirty = false, saving = false }: { action(): void; dirty?: boolean; saving?: boolean }) {
  const { requestNavigation } = useUnsavedChangesNavigation();
  useDirtyRegistration({ id: 'editor', dirty, saving, onDiscard: () => undefined });
  const navigate = () => requestNavigation(action);
  useShortcuts({ create: navigate, back: navigate, search: action });
  return <main><form className="case-form"><input aria-label="标题"/><textarea aria-label="正文"/>
    <button type="button" data-save disabled={saving} onClick={action}>保存</button>
    <button type="button" data-cancel onClick={navigate}>取消</button>
  </form></main>;
}
const keys = [
  { key: 'n', ctrlKey: true }, { key: 's', ctrlKey: true }, { key: 'Enter', ctrlKey: true },
  { key: 'k', ctrlKey: true }, { key: 'ArrowLeft', altKey: true }, { key: 'Escape' }
];
it.each(keys)('suppresses $key while composing, with modifier conflicts and inside modal dialogs', key => {
  const action = vi.fn();
  render(<Editor action={action}/>);
  const input = screen.getByLabelText('标题');
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { metaKey: true }, { shiftKey: true }]) {
    fireEvent.keyDown(input, { ...key, ...flags });
  }
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, key);
  fireEvent.compositionEnd(input);
  const dialog = render(<div role="dialog"/>);
  fireEvent.keyDown(input, key);
  dialog.unmount();
  expect(action).not.toHaveBeenCalled();
  fireEvent.keyDown(input, key);
  expect(action).toHaveBeenCalledOnce();
});

it.each([false, true])('protects multiline input and disables writes while saving=%s', saving => {
  const action = vi.fn();
  render(<Editor action={action} saving={saving}/>);
  const area = screen.getByLabelText('正文');
  for (const key of ['Enter', 'n']) fireEvent.keyDown(area, { key, ctrlKey: true });
  fireEvent.keyDown(area, { key: 's', ctrlKey: true, repeat: true });
  expect(action).not.toHaveBeenCalled();
  fireEvent.keyDown(area, { key: 's', ctrlKey: true });
  expect(action).toHaveBeenCalledTimes(saving ? 0 : 1);
});

it.each([false, true].flatMap(dirty => [false, true].flatMap(saving =>
  [keys[0], keys[4], keys[5]].map(key => ({ ...key, dirty, saving })))))('guards $key dirty=$dirty saving=$saving', ({ dirty, saving, ...key }) => {
  const action = vi.fn();
  render(<UnsavedChangesProvider><Editor action={action} dirty={dirty} saving={saving}/></UnsavedChangesProvider>);
  const input = screen.getByLabelText('标题');
  fireEvent.keyDown(input, key);
  if (!dirty && !saving) { expect(action).toHaveBeenCalledOnce(); return; }
  expect(action).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(action).not.toHaveBeenCalled();
  fireEvent.keyDown(input, key);
  fireEvent.click(screen.getByText('放弃修改'));
  expect(action).toHaveBeenCalledTimes(saving ? 0 : 1);
});
