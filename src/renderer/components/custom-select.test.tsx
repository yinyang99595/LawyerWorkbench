// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CustomSelect, type CustomSelectOptionInput } from './custom-select';

const TOKENS: Record<string, string> = {
  '--select-popover-gap': '4px',
  '--select-viewport-margin': '8px',
  '--select-popover-max-height': '320px',
  '--select-popover-min-width': '132px',
  '--select-option-height': '32px',
  '--select-popover-padding': '4px'
};

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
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

function mockTriggerRect(trigger: HTMLElement, value: DOMRect): void {
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(value);
}

interface HarnessProps {
  options: ReadonlyArray<CustomSelectOptionInput>;
  initial?: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  onChange?: (value: string) => void;
}

function Harness({ options, initial = '', placeholder, disabled, invalid, onChange }: HarnessProps) {
  const [value, setValue] = useState(initial);
  return (
    <CustomSelect
      aria-label="测试选择"
      value={value}
      options={options}
      placeholder={placeholder}
      disabled={disabled}
      invalid={invalid}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

const BASIC_OPTIONS = [
  { value: 'a', label: 'Alpha 选项' },
  { value: 'b', label: 'Beta 选项' },
  { value: 'c', label: 'Gamma 选项' },
  { value: 'd', label: 'Delta 选项' }
];

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
  Object.entries(TOKENS).forEach(([name, value]) => document.documentElement.style.setProperty(name, value));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.keys(TOKENS).forEach((name) => document.documentElement.style.removeProperty(name));
  document.documentElement.style.removeProperty('--dur-select-close');
});

it('exposes combobox/listbox/option semantics and selects with the mouse through a body portal', async () => {
  const onChange = vi.fn();
  const { container } = render(<Harness options={BASIC_OPTIONS} initial="b" onChange={onChange} />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  const listboxId = trigger.getAttribute('aria-controls');
  expect(listboxId).toBeTruthy();
  expect(trigger.textContent).toBe('Beta 选项');

  await userEvent.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const listbox = screen.getByRole('listbox', { name: '测试选择' });
  expect(listbox.id).toBe(listboxId);
  // Portal 渲染到 document.body，脱离原组件容器，避免被父级 overflow 裁剪。
  expect(container.contains(listbox)).toBe(false);
  expect(document.body.contains(listbox)).toBe(true);

  const selected = screen.getByRole('option', { name: 'Beta 选项' });
  expect(selected.getAttribute('aria-selected')).toBe('true');
  expect(selected.querySelector('.lucide-check')).toBeTruthy();
  expect(screen.getByRole('option', { name: 'Alpha 选项' }).getAttribute('aria-selected')).toBe('false');
  expect(screen.getByRole('option', { name: 'Alpha 选项' }).querySelector('.lucide-check')).toBeNull();
  expect(trigger.getAttribute('aria-activedescendant')).toBe(selected.id);

  await userEvent.hover(screen.getByRole('option', { name: 'Gamma 选项' }));
  expect(screen.getByRole('option', { name: 'Gamma 选项' }).getAttribute('data-active')).toBe('true');
  expect(selected.getAttribute('data-active')).toBeNull();

  await userEvent.click(screen.getByRole('option', { name: 'Gamma 选项' }));
  expect(onChange).toHaveBeenCalledWith('c');
  expect(trigger.textContent).toBe('Gamma 选项');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('supports keyboard navigation, Home/End, Space/Enter selection and Escape focus return', async () => {
  const onChange = vi.fn();
  render(<Harness options={BASIC_OPTIONS} initial="b" onChange={onChange} />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  trigger.focus();

  await userEvent.keyboard(' ');
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const options = screen.getAllByRole('option');
  expect(trigger.getAttribute('aria-activedescendant')).toBe(options[1]?.id);

  await userEvent.keyboard('{ArrowDown}');
  expect(screen.getByRole('option', { name: 'Gamma 选项' }).getAttribute('data-active')).toBe('true');
  await userEvent.keyboard('{End}');
  expect(screen.getByRole('option', { name: 'Delta 选项' }).getAttribute('data-active')).toBe('true');
  await userEvent.keyboard('{Home}');
  expect(screen.getByRole('option', { name: 'Alpha 选项' }).getAttribute('data-active')).toBe('true');
  await userEvent.keyboard('{ArrowUp}');
  expect(screen.getByRole('option', { name: 'Alpha 选项' }).getAttribute('data-active')).toBe('true');
  await userEvent.keyboard('{ArrowDown}');
  expect(screen.getByRole('option', { name: 'Beta 选项' }).getAttribute('data-active')).toBe('true');
  await userEvent.keyboard('{End}');
  expect(screen.getByRole('option', { name: 'Delta 选项' }).getAttribute('data-active')).toBe('true');
  await userEvent.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledWith('d');
  expect(trigger.textContent).toBe('Delta 选项');

  const windowKeydown = vi.fn();
  window.addEventListener('keydown', windowKeydown);
  await userEvent.keyboard('{Enter}');
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  await userEvent.keyboard('{Escape}');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(windowKeydown).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
  window.removeEventListener('keydown', windowKeydown);
});

it('supports type-ahead matching by option label', async () => {
  const onChange = vi.fn();
  render(<Harness options={BASIC_OPTIONS} onChange={onChange} />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  trigger.focus();
  await userEvent.keyboard('g');
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('option', { name: 'Gamma 选项' }).getAttribute('data-active')).toBe('true');
  await userEvent.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledWith('c');
});

it('does not open when disabled and cannot be expanded by click or keyboard', async () => {
  render(<Harness options={BASIC_OPTIONS} disabled />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  expect((trigger as HTMLButtonElement).disabled).toBe(true);
  expect(trigger.closest('.custom-select')?.getAttribute('data-disabled')).toBe('true');
  await userEvent.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('uses type="button" so selecting inside a form never triggers an implicit submit', async () => {
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
  const onChange = vi.fn();
  render(
    <form onSubmit={onSubmit}>
      <Harness options={BASIC_OPTIONS} onChange={onChange} />
      <button type="submit">提交</button>
    </form>
  );
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  expect(trigger.getAttribute('type')).toBe('button');
  trigger.focus();
  await userEvent.keyboard('{Enter}{ArrowDown}{Enter}');
  expect(onChange).toHaveBeenCalledWith('b');
  await userEvent.click(trigger);
  await userEvent.click(screen.getByRole('option', { name: 'Gamma 选项' }));
  expect(onChange).toHaveBeenLastCalledWith('c');
  expect(onSubmit).not.toHaveBeenCalled();
});

it('closes on outside mouse down and on Tab without selecting', async () => {
  const onChange = vi.fn();
  render(<Harness options={BASIC_OPTIONS} onChange={onChange} />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  await userEvent.click(trigger);
  expect(screen.getByRole('listbox')).toBeTruthy();
  await userEvent.click(document.body);
  expect(screen.queryByRole('listbox')).toBeNull();

  await userEvent.click(trigger);
  expect(screen.getByRole('listbox')).toBeTruthy();
  await userEvent.keyboard('{Tab}');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it('flips upward near the bottom edge, aligns to the right edge near the viewport boundary, and caps height with scrolling', async () => {
  const many = Array.from({ length: 20 }, (_, index) => ({ value: String(index), label: `长文本选项 ${index}` }));
  const { unmount } = render(<Harness options={many} />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  mockTriggerRect(trigger, makeRect(100, 700, 140, 34));
  await userEvent.click(trigger);
  const listbox = screen.getByRole('listbox', { name: '测试选择' });
  expect(listbox.getAttribute('data-placement')).toBe('top');
  expect(listbox.style.bottom).toBe('72px');
  expect(listbox.style.top).toBe('');
  expect(listbox.style.maxHeight).toBe('320px');
  unmount();

  render(<Harness options={BASIC_OPTIONS} />);
  const edgeTrigger = screen.getByRole('combobox', { name: '测试选择' });
  mockTriggerRect(edgeTrigger, makeRect(950, 100, 60, 34));
  await userEvent.click(edgeTrigger);
  const edgeListbox = screen.getByRole('listbox', { name: '测试选择' });
  expect(edgeListbox.getAttribute('data-placement')).toBe('bottom');
  expect(edgeListbox.style.left).toBe('878px');
  expect(edgeListbox.style.minWidth).toBe('132px');
  expect(edgeListbox.style.maxWidth).toBe('1008px');
  expect(edgeListbox.style.width).toBe('max-content');
  expect(edgeListbox.style.maxHeight).toBe('320px');
});

it('widens the popover to fit long option labels within the viewport margin and clamps near edges', async () => {
  const cases = [
    { value: 'long', label: '张某某与某某公司劳动合同纠纷一审代理案件（2026）晋民初12345号' },
    { value: 'short', label: '合同纠纷' }
  ];
  render(<Harness options={cases} />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  mockTriggerRect(trigger, makeRect(700, 100, 180, 34));
  const popoverRect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('custom-select-popover')) return makeRect(0, 0, 520, 200);
    if (this === trigger) return makeRect(700, 100, 180, 34);
    return makeRect(0, 0, 0, 0);
  });
  await userEvent.click(trigger);
  const listbox = screen.getByRole('listbox', { name: '测试选择' });
  // 520px 内容宽度超过触发器右边缘：改为右对齐触发器的右边缘（880 - 520 = 360），仍完整留在视口内。
  expect(listbox.style.left).toBe('360px');
  expect(listbox.style.width).toBe('max-content');
  expect(listbox.style.minWidth).toBe('180px');
  expect(listbox.style.maxWidth).toBe('1008px');
  expect(screen.getByRole('option', { name: cases[0].label })).toBeTruthy();

  // 内容极长时被视口边距内的 max-width 约束，并夹在左边距处。
  popoverRect.mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('custom-select-popover')) return makeRect(0, 0, 2000, 200);
    if (this === trigger) return makeRect(700, 100, 180, 34);
    return makeRect(0, 0, 0, 0);
  });
  fireEvent(window, new Event('resize'));
  await waitFor(() => expect(screen.getByRole('listbox', { name: '测试选择' }).style.left).toBe('8px'));
  const clamped = screen.getByRole('listbox', { name: '测试选择' });
  expect(clamped.style.maxWidth).toBe('1008px');
  expect(clamped.style.minWidth).toBe('180px');
});

it('shows all nine case-status options without half-clipped rows within the configured max height', async () => {
  const statuses = ['全部状态 (3)', '咨询 (0)', '委托 (0)', '立案 (1)', '审理中 (2)', '已判决 (0)', '执行中 (0)', '已结案 (0)', '已归档 (0)'];
  render(<Harness options={statuses.map((label) => ({ value: label, label }))} />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  mockTriggerRect(trigger, makeRect(24, 260, 240, 28));
  await userEvent.click(trigger);
  const listbox = screen.getByRole('listbox', { name: '测试选择' });
  const maxHeight = Number.parseFloat(listbox.style.maxHeight);
  const options = within(listbox).getAllByRole('option');
  expect(options).toHaveLength(9);
  expect(maxHeight).toBeGreaterThanOrEqual(options.length * 32 + 4 * 2);
  expect(screen.getByRole('option', { name: '已归档 (0)' })).toBeTruthy();
});

it('handles placeholder, empty options, invalid state and long labels without losing context', async () => {
  const longLabel = '这是一个非常非常长的证据名称用于验证截断与标题提示不会撑破布局';
  const { unmount } = render(<Harness options={[]} placeholder="请选择证据" />);
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  expect(trigger.textContent).toBe('请选择证据');
  expect(trigger.querySelector('[data-placeholder="true"]')).toBeTruthy();
  await userEvent.click(trigger);
  expect(screen.getByText('暂无可选项')).toBeTruthy();
  expect(screen.queryByRole('option')).toBeNull();
  unmount();

  const { container } = render(
    <div>
      <Harness options={[{ value: 'long', label: longLabel }]} initial="long" invalid />
    </div>
  );
  const invalidTrigger = screen.getByRole('combobox', { name: '测试选择' });
  expect(invalidTrigger.getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelector('.custom-select')?.getAttribute('data-invalid')).toBe('true');
  expect(invalidTrigger.textContent).toBe(longLabel);
  expect(invalidTrigger.getAttribute('title')).toBe(longLabel);
  await userEvent.click(invalidTrigger);
  const option = screen.getByRole('option', { name: longLabel });
  expect(option.getAttribute('title')).toBe(longLabel);
  expect(within(option).getByText(longLabel)).toBeTruthy();
  expect(option.querySelector('.lucide-check')).toBeTruthy();
  expect(option.getAttribute('aria-selected')).toBe('true');
});

it('skips disabled options during keyboard navigation and mouse selection', async () => {
  const onChange = vi.fn();
  render(
    <Harness
      options={[
        { value: 'a', label: 'Alpha' },
        { value: 'b', label: 'Beta', disabled: true },
        { value: 'c', label: 'Gamma' }
      ]}
      onChange={onChange}
    />
  );
  const trigger = screen.getByRole('combobox', { name: '测试选择' });
  trigger.focus();
  await userEvent.keyboard('{ArrowDown}');
  expect(screen.getByRole('option', { name: 'Alpha' }).getAttribute('data-active')).toBe('true');
  await userEvent.keyboard('{ArrowDown}');
  expect(screen.getByRole('option', { name: 'Gamma' }).getAttribute('data-active')).toBe('true');
  await userEvent.click(screen.getByRole('option', { name: 'Beta' }));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByRole('listbox')).toBeTruthy();
  await userEvent.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledWith('c');
  await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
});