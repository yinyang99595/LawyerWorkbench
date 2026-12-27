// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomDatePicker, type CustomDatePickerMode } from './custom-date-picker';

const TOKENS: Record<string, string> = {
  '--date-popover-gap': '6px',
  '--date-viewport-margin': '8px',
  '--date-popover-width': '304px',
  '--date-popover-estimated-height': '392px',
  '--date-popover-datetime-estimated-height': '492px',
  '--date-duration-close': '0ms'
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

interface HarnessProps {
  initial?: string;
  mode?: CustomDatePickerMode;
  disabled?: boolean;
  invalid?: boolean;
  clearable?: boolean;
  size?: 'md' | 'sm';
  placeholder?: string;
  onChange?: (value: string) => void;
}

function Harness({ initial = '', mode = 'date', disabled, invalid, clearable, size, placeholder, onChange }: HarnessProps) {
  const [value, setValue] = useState(initial);
  return (
    <CustomDatePicker
      aria-label="测试日期"
      mode={mode}
      size={size}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      invalid={invalid}
      clearable={clearable}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

function previewNode(): HTMLElement {
  const node = document.querySelector<HTMLElement>('.custom-date-preview');
  if (!node) throw new Error('preview bar not found');
  return node;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 27, 10, 0, 0));
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
  Object.entries(TOKENS).forEach(([name, value]) => document.documentElement.style.setProperty(name, value));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.keys(TOKENS).forEach((name) => document.documentElement.style.removeProperty(name));
});

describe('CustomDatePicker', () => {
  it('opens from the trigger in a body portal and selects a day with the mouse', async () => {
    const onChange = vi.fn();
    const { container } = render(<Harness initial="2026-12-20" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect((trigger as HTMLInputElement).value).toBe('2026年12月20日');

    await userEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
    expect(trigger.getAttribute('aria-controls')).toBe(dialog.id);
    expect(container.contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
    expect(dialog.getAttribute('data-placement')).toBe('bottom');

    const grid = within(dialog).getByRole('grid');
    expect(grid).toBeTruthy();
    const selected = within(dialog).getByRole('gridcell', { name: '2026年12月20日 周日' });
    expect(selected.getAttribute('aria-selected')).toBe('true');
    const today = within(dialog).getByRole('gridcell', { name: '2026年12月27日 周日' });
    expect(today.getAttribute('aria-current')).toBe('date');
    expect(today.getAttribute('data-today')).toBe('true');
    expect(within(dialog).getByRole('gridcell', { name: '2026年12月31日 周四' }).getAttribute('aria-label')).toBe('2026年12月31日 周四');

    // 点击浮层中的非本月日期会切月并选中，同时关闭并回焦触发器。
    const outside = within(dialog).getByRole('gridcell', { name: '2027年1月1日 周五' });
    expect(outside.getAttribute('data-outside')).toBe('true');
    await userEvent.click(outside);
    expect(onChange).toHaveBeenCalledWith('2027-01-01');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect((trigger as HTMLInputElement).value).toBe('2027年1月1日');
    expect(document.activeElement).toBe(trigger);
  });

  it('updates the bottom preview on every hovered cell and falls back on mouse leave', async () => {
    render(<Harness initial="2026-12-20" />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    await userEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
    expect(previewNode().textContent).toBe('2026年12月20日 周日 · 7天前');

    const target = within(dialog).getByRole('gridcell', { name: '2026年12月31日 周四' });
    await userEvent.hover(target);
    expect(previewNode().textContent).toBe('2026年12月31日 周四 · 4天后');
    expect(previewNode().getAttribute('data-preview')).toBe('2026-12-31');

    await userEvent.hover(within(dialog).getByRole('gridcell', { name: '2026年12月27日 周日' }));
    expect(previewNode().textContent).toBe('2026年12月27日 周日 · 今天');

    fireEvent.mouseLeave(within(dialog).getByRole('grid'));
    expect(previewNode().textContent).toBe('2026年12月20日 周日 · 7天前');
  });

  it('shows guide copy when empty and applies pointer sheen coordinates only as runtime input', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(hover: hover)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    });
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    expect((trigger as HTMLInputElement).value).toBe('');
    await userEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
    expect(previewNode().textContent).toBe('选择一个日期');

    const target = within(dialog).getByRole('gridcell', { name: '2026年12月31日 周四' });
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 36, 36));
    await userEvent.hover(target);
    expect(previewNode().textContent).toBe('2026年12月31日 周四 · 4天后');
    fireEvent.mouseMove(target, { clientX: 18, clientY: 9 });
    expect(target.style.getPropertyValue('--date-sheen-x')).toBe('50%');
    expect(target.style.getPropertyValue('--date-sheen-y')).toBe('25%');
    fireEvent.mouseLeave(target);
    expect(target.style.getPropertyValue('--date-sheen-x')).toBe('');

    fireEvent.mouseLeave(within(dialog).getByRole('grid'));
    expect(previewNode().textContent).toBe('选择一个日期');
  });

  it('selects today, tomorrow, next week and next month start from the in-popover shortcut bar', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });

    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('button', { name: '今天' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-27');
    expect(screen.queryByRole('dialog')).toBeNull();

    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('button', { name: '明天' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-28');

    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('button', { name: '下周' }));
    expect(onChange).toHaveBeenLastCalledWith('2027-01-03');

    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('button', { name: '下月初' }));
    expect(onChange).toHaveBeenLastCalledWith('2027-01-01');
    expect(screen.queryByRole('dialog')).toBeNull();

    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('button', { name: '清除' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect((trigger as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('button', { name: '清空测试日期' })).toBeNull();
  });

  it('switches to the year/month quick grid and jumps to a distant month', async () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-12-20" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: '切换年月快速选择，当前 2026年12月' }));

    const dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
    expect(dialog.getAttribute('data-view')).toBe('quick');
    expect(within(dialog).getByRole('group', { name: '快速选择年份' })).toBeTruthy();
    expect(within(dialog).getByRole('group', { name: '快速选择月份' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '2024年' }).getAttribute('aria-pressed')).toBe('false');
    expect(within(dialog).getByRole('button', { name: '12月' }).getAttribute('aria-pressed')).toBe('true');

    await userEvent.click(within(dialog).getByRole('button', { name: '2024年' }));
    expect(within(dialog).getByRole('button', { name: '2024年' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(within(dialog).getByRole('button', { name: '上一年' }));
    expect(within(dialog).getByRole('button', { name: '2023年' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(within(dialog).getByRole('button', { name: '下一年' }));
    expect(within(dialog).getByRole('button', { name: '2024年' }).getAttribute('aria-pressed')).toBe('true');

    await userEvent.click(within(dialog).getByRole('button', { name: '3月' }));
    expect(dialog.getAttribute('data-view')).toBe('days');
    expect(within(dialog).getByRole('button', { name: '切换年月快速选择，当前 2024年3月' })).toBeTruthy();
    const day = within(dialog).getByRole('gridcell', { name: '2024年3月15日 周五' });
    await userEvent.click(day);
    expect(onChange).toHaveBeenCalledWith('2024-03-15');
  });

  it('clears with one click or keyboard activation and hides the clear affordance when empty', async () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-12-31" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    const clear = screen.getByRole('button', { name: '清空测试日期' });
    await userEvent.click(clear);
    expect(onChange).toHaveBeenLastCalledWith('');
    expect((trigger as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('button', { name: '清空测试日期' })).toBeNull();

    cleanup();
    render(<Harness initial="2026-12-31" onChange={onChange} />);
    const clearAgain = screen.getByRole('button', { name: '清空测试日期' });
    clearAgain.focus();
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('supports datetime selection, preserves time, adjusts hours/minutes, presets and confirm', async () => {
    const onChange = vi.fn();
    render(<Harness mode="datetime" initial="2026-12-31T09:00" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    expect((trigger as HTMLInputElement).value).toBe('2026年12月31日 09:00');
    await userEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
    expect(dialog.getAttribute('data-mode')).toBe('datetime');
    expect(within(dialog).getByRole('group', { name: '调整时间' })).toBeTruthy();
    expect(within(dialog).getByRole('group', { name: '常用时段' })).toBeTruthy();

    await userEvent.click(within(dialog).getByRole('gridcell', { name: '2026年12月30日 周三' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-30T09:00');
    expect(screen.getByRole('dialog', { name: '测试日期选择器' })).toBeTruthy();

    await userEvent.click(within(dialog).getByRole('button', { name: '14:00' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-30T14:00');
    expect(within(dialog).getByRole('button', { name: '14:00' }).getAttribute('aria-pressed')).toBe('true');

    await userEvent.click(within(dialog).getByRole('button', { name: '小时加一' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-30T15:00');
    await userEvent.click(within(dialog).getByRole('button', { name: '分钟加五' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-30T15:05');
    await userEvent.click(within(dialog).getByRole('button', { name: '小时减一' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-30T14:05');
    await userEvent.click(within(dialog).getByRole('button', { name: '分钟减五' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-30T14:00');

    await userEvent.click(within(dialog).getByRole('button', { name: '确定' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect((trigger as HTMLInputElement).value).toBe('2026年12月30日 14:00');
  });

  it('defaults to 09:00 when a datetime value is empty and a date is picked', async () => {
    const onChange = vi.fn();
    render(<Harness mode="datetime" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    expect((trigger as HTMLInputElement).value).toBe('');
    await userEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
    expect(previewNode().textContent).toBe('选择日期和时间');
    await userEvent.click(within(dialog).getByRole('gridcell', { name: '2026年12月31日 周四' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-31T09:00');
    await userEvent.click(within(dialog).getByRole('button', { name: '10:00' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-31T10:00');
  });

  it('closes with Escape and returns focus to the trigger from the grid', async () => {
    render(<Harness initial="2026-12-20" />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    const dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
    expect(dialog).toBeTruthy();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2026年12月20日 周日');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect((trigger as HTMLInputElement).value).toBe('2026年12月20日');
  });

  it('supports arrow keys, week/year jumps, cross-month navigation and Enter selection', async () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-12-31" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2026年12月31日 周四');

    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2027年1月1日 周五');
    expect(screen.getByRole('button', { name: '切换年月快速选择，当前 2027年1月' })).toBeTruthy();
    expect(previewNode().textContent).toBe('2027年1月1日 周五 · 5天后');

    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2027年1月8日 周五');
    await userEvent.keyboard('{ArrowUp}{ArrowLeft}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2026年12月31日 周四');

    await userEvent.keyboard('{Home}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2026年12月28日 周一');
    await userEvent.keyboard('{End}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2027年1月3日 周日');

    await userEvent.keyboard('{PageDown}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2027年2月3日 周三');
    expect(screen.getByRole('button', { name: '切换年月快速选择，当前 2027年2月' })).toBeTruthy();
    await userEvent.keyboard('{PageUp}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2027年1月3日 周日');
    await userEvent.keyboard('{Shift>}{PageDown}{/Shift}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2028年1月3日 周一');
    await userEvent.keyboard('{Shift>}{PageUp}{/Shift}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('2027年1月3日 周日');

    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('2027-01-03');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('never submits a surrounding form from trigger, clear, navigation or grid buttons', async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const onChange = vi.fn();
    render(
      <form onSubmit={onSubmit}>
        <CustomDatePicker aria-label="表单日期" value="2026-12-20" onChange={onChange} />
        <button type="submit">提交表单</button>
      </form>
    );
    const trigger = screen.getByRole('combobox', { name: '表单日期' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const dialog = screen.getByRole('dialog', { name: '表单日期选择器' });
    for (const button of within(dialog).getAllByRole('button')) {
      expect(button.getAttribute('type')).toBe('button');
    }
    await userEvent.click(within(dialog).getByRole('button', { name: '下个月' }));
    await userEvent.click(within(dialog).getByRole('gridcell', { name: '2026年12月31日 周四' }));
    await userEvent.click(screen.getByRole('button', { name: '打开表单日期日历' }));
    await userEvent.click(screen.getByRole('button', { name: '清空表单日期' }));
    expect(onSubmit).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: '提交表单' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('handles disabled and invalid states and validates typed format input', async () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-12-20" disabled onChange={onChange} />);
    const disabledTrigger = screen.getByRole('combobox', { name: '测试日期' });
    expect((disabledTrigger as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: '打开测试日期日历' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: '清空测试日期' })).toBeNull();
    await userEvent.click(disabledTrigger);
    expect(screen.queryByRole('dialog')).toBeNull();

    cleanup();
    render(<Harness initial="2026-12-20" invalid onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
    expect(trigger.closest('.custom-date')?.getAttribute('data-invalid')).toBe('true');

    fireEvent.focus(trigger);
    fireEvent.change(trigger, { target: { value: '2026-02-30' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
    fireEvent.blur(trigger);
    expect((trigger as HTMLInputElement).value).toBe('2026年12月20日');
    expect(trigger.getAttribute('aria-invalid')).toBe('true'); // 仍由 invalid 属性驱动

    fireEvent.focus(trigger);
    fireEvent.change(trigger, { target: { value: '2026-12-25' } });
    expect(onChange).toHaveBeenCalledWith('2026-12-25');
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
  });

  it('accepts typed valid date and datetime formats and rejects malformed values', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    await userEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: '测试日期选择器' })).toBeTruthy();
    fireEvent.change(trigger, { target: { value: '2026/12/25' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(trigger, { target: { value: '2026-12-25' } });
    expect(onChange).toHaveBeenLastCalledWith('2026-12-25');
    expect(trigger.getAttribute('aria-invalid')).toBeNull();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    await waitFor(() => expect((trigger as HTMLInputElement).value).toBe('2026年12月25日'));

    cleanup();
    const onDateTime = vi.fn();
    render(<Harness mode="datetime" onChange={onDateTime} />);
    const dtTrigger = screen.getByRole('combobox', { name: '测试日期' });
    dtTrigger.focus();
    fireEvent.change(dtTrigger, { target: { value: '2026-12-31T24:00' } });
    expect(onDateTime).not.toHaveBeenCalled();
    fireEvent.change(dtTrigger, { target: { value: '2026-12-31 08:30' } });
    expect(onDateTime).toHaveBeenLastCalledWith('2026-12-31T08:30');
  });

  it('keeps the formatted display while open and starts direct entry from the first typed character', async () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-12-20" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    await userEvent.click(trigger);
    expect((trigger as HTMLInputElement).value).toBe('2026年12月20日');
    expect(screen.getByRole('dialog', { name: '测试日期选择器' })).toBeTruthy();

    await userEvent.keyboard('2');
    expect((trigger as HTMLInputElement).value).toBe('2');
    await userEvent.keyboard('026-12-25');
    expect(onChange).toHaveBeenLastCalledWith('2026-12-25');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect((trigger as HTMLInputElement).value).toBe('2026年12月25日'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps controlled value synchronization when the value prop changes externally or clears', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<CustomDatePicker aria-label="受控日期" value="2026-12-20" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '受控日期' });
    expect((trigger as HTMLInputElement).value).toBe('2026年12月20日');

    rerender(<CustomDatePicker aria-label="受控日期" value="2027-02-01" onChange={onChange} />);
    expect((trigger as HTMLInputElement).value).toBe('2027年2月1日');
    await userEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '受控日期选择器' });
    expect(within(dialog).getByRole('button', { name: '切换年月快速选择，当前 2027年2月' })).toBeTruthy();
    expect(within(dialog).getByRole('gridcell', { name: '2027年2月1日 周一' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(trigger, { key: 'Escape' });

    rerender(<CustomDatePicker aria-label="受控日期" value="" onChange={onChange} />);
    expect((trigger as HTMLInputElement).value).toBe('');
    expect(trigger.getAttribute('placeholder')).toBe('选择日期');
  });

  it('keeps an existing date when Backspace is pressed once, enters edit mode without invalid styling and only deletes on the next press', async () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-12-20" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' }) as HTMLInputElement;
    trigger.focus();
    await userEvent.keyboard('{Backspace}');
    await waitFor(() => expect(trigger.value).toBe('2026-12-20'));
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-invalid')).toBeNull();
    expect(trigger.closest('.custom-date')?.getAttribute('data-invalid')).toBeNull();
    await waitFor(() => expect(trigger.selectionStart).toBe(10));

    await userEvent.keyboard('{Backspace}');
    expect(trigger.value).toBe('2026-12-2');
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-invalid')).toBeNull();

    fireEvent.blur(trigger);
    expect(trigger.value).toBe('2026年12月20日');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps an existing datetime when Delete is pressed once', async () => {
    const onChange = vi.fn();
    render(<Harness mode="datetime" initial="2026-12-20T09:30" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' }) as HTMLInputElement;
    trigger.focus();
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(trigger.value).toBe('2026-12-20 09:30'));
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-invalid')).toBeNull();
  });

  it('does not flag the first digit of a re-entry as invalid or clear the controlled value', async () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-12-20" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' }) as HTMLInputElement;
    trigger.focus();
    await userEvent.keyboard('2');
    expect(trigger.value).toBe('2');
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger.getAttribute('data-value')).toBe('2026-12-20');
    expect(trigger.getAttribute('aria-invalid')).toBeNull();
    expect(trigger.closest('.custom-date')?.getAttribute('data-invalid')).toBeNull();

    await userEvent.keyboard('026-12-25');
    expect(onChange).toHaveBeenLastCalledWith('2026-12-25');
    await waitFor(() => expect((trigger as HTMLInputElement).value).toBe('2026-12-25'));
  });

  it('does not overwrite in-progress text or move the caret when the value prop refreshes during editing', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<CustomDatePicker aria-label="受控日期" value="2026-12-20" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '受控日期' }) as HTMLInputElement;
    trigger.focus();
    await userEvent.keyboard('2027');
    expect(trigger.value).toBe('2027');
    expect(trigger.getAttribute('aria-invalid')).toBeNull();

    trigger.setSelectionRange(2, 2);
    rerender(<CustomDatePicker aria-label="受控日期" value="2028-03-05" onChange={onChange} />);
    expect(trigger.value).toBe('2027');
    expect(trigger.selectionStart).toBe(2);
    expect(trigger.selectionEnd).toBe(2);

    trigger.setSelectionRange(4, 4);
    await userEvent.keyboard('-01-02');
    expect(onChange).toHaveBeenCalledWith('2027-01-02');
    fireEvent.blur(trigger);
    expect(trigger.value).toBe('2028年3月5日');
  });

  it('flips upward near the bottom edge, right-aligns near the right edge and repositions on scroll/resize', async () => {
    render(<Harness initial="2026-12-20" />);
    const trigger = screen.getByRole('combobox', { name: '测试日期' });
    const anchor = trigger.closest('.custom-date') as HTMLElement;
    const rectSpy = vi.spyOn(anchor, 'getBoundingClientRect');
    rectSpy.mockReturnValue(makeRect(850, 700, 176, 34));

    await userEvent.click(trigger);
    let dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
    expect(dialog.getAttribute('data-placement')).toBe('top');
    expect(dialog.style.left).toBe('712px');
    expect(dialog.style.width).toBe('304px');
    expect(dialog.style.top).toBe('');
    expect(dialog.style.bottom).toBe('74px');

    rectSpy.mockReturnValue(makeRect(80, 100, 176, 34));
    fireEvent.scroll(document);
    await waitFor(() => expect(dialog.getAttribute('data-placement')).toBe('bottom'));
    expect(dialog.style.top).toBe('140px');
    expect(dialog.style.bottom).toBe('');
    expect(dialog.style.left).toBe('80px');

    rectSpy.mockReturnValue(makeRect(850, 360, 176, 34));
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 400 });
    fireEvent(window, new Event('resize'));
    await waitFor(() => {
      dialog = screen.getByRole('dialog', { name: '测试日期选择器' });
      expect(dialog.getAttribute('data-placement')).toBe('top');
    });
    expect(dialog.style.bottom).toBe('46px');
    expect(dialog.style.top).toBe('');
  });
});