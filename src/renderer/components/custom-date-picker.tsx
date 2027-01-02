import {
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight, Minus, Plus, X } from 'lucide-react';
import { IconTooltipButton } from './icon-tooltip';

export type CustomDatePickerMode = 'date' | 'datetime';
export type CustomDatePickerSize = 'md' | 'sm';

export interface CustomDatePickerProps {
  /** `mode="date"` 为 YYYY-MM-DD 或 ''；`mode="datetime"` 为 YYYY-MM-DDTHH:mm 或 ''。 */
  value: string;
  onChange(value: string): void;
  'aria-label': string;
  'aria-describedby'?: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  mode?: CustomDatePickerMode;
  size?: CustomDatePickerSize;
  clearable?: boolean;
  className?: string;
  id?: string;
  title?: string;
}

interface DateOnly {
  year: number;
  month: number;
  day: number;
}

interface DateParts extends DateOnly {
  hour: number;
  minute: number;
}

interface CalendarCell extends DateOnly {
  key: string;
  outside: boolean;
}

interface PopoverPosition {
  left: number;
  width: number;
  maxHeight: number;
  placement: 'top' | 'bottom';
  top?: number;
  bottom?: number;
}

type CalendarView = 'days' | 'quick';
type ShortcutKind = 'today' | 'tomorrow' | 'nextWeek' | 'nextMonthStart';

const WEEKDAY_SHORT = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;
const WEEKDAY_LONG = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
const TIME_PRESETS = [9 * 60, 10 * 60, 14 * 60, 16 * 60] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0, 12).getDate();
}

function dateKey(parts: DateOnly): string {
  return `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function parseDateKey(raw: string): DateOnly | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

function parseValue(raw: string, mode: CustomDatePickerMode): DateParts | null {
  const text = raw.trim();
  if (!text) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  if (mode === 'date') {
    if (match[4] !== undefined || match[5] !== undefined) return null;
    return { year, month, day, hour: 9, minute: 0 };
  }
  if (match[4] === undefined || match[5] === undefined) return null;
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (hour > 23 || minute > 59) return null;
  return { year, month, day, hour, minute };
}

function formatCanonical(parts: DateParts, mode: CustomDatePickerMode): string {
  const key = dateKey(parts);
  return mode === 'datetime' ? `${key}T${pad2(parts.hour)}:${pad2(parts.minute)}` : key;
}

function formatDisplay(raw: string, mode: CustomDatePickerMode): string {
  const parts = parseValue(raw, mode);
  if (!parts) return raw;
  const date = `${parts.year}年${parts.month}月${parts.day}日`;
  return mode === 'datetime' ? `${date} ${pad2(parts.hour)}:${pad2(parts.minute)}` : date;
}

function formatEditText(raw: string, mode: CustomDatePickerMode): string {
  const parts = parseValue(raw, mode);
  if (!parts) return raw;
  return mode === 'datetime'
    ? `${dateKey(parts)} ${pad2(parts.hour)}:${pad2(parts.minute)}`
    : dateKey(parts);
}

/** 完整日期 / 日期时间文本的长度（date: YYYY-MM-DD=10；datetime: YYYY-MM-DD HH:mm=16）。 */
function completeInputLength(mode: CustomDatePickerMode): number {
  return mode === 'datetime' ? 16 : 10;
}

function weekdayIndex(parts: DateOnly): number {
  return new Date(parts.year, parts.month - 1, parts.day, 12).getDay();
}

function fullDateLabel(parts: DateOnly): string {
  return `${parts.year}年${parts.month}月${parts.day}日 ${WEEKDAY_LONG[weekdayIndex(parts)]}`;
}

function todayOnly(): DateOnly {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

function addDaysOnly(base: DateOnly, delta: number): DateOnly {
  const value = new Date(base.year, base.month - 1, base.day, 12);
  value.setDate(value.getDate() + delta);
  return { year: value.getFullYear(), month: value.getMonth() + 1, day: value.getDate() };
}

function addMonthsOnly(base: DateOnly, delta: number): DateOnly {
  const total = base.year * 12 + (base.month - 1) + delta;
  const year = Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12 + 1;
  const day = Math.min(base.day, daysInMonth(year, month));
  return { year, month, day };
}

function nextMonthStart(base: DateOnly): DateOnly {
  return base.month === 12
    ? { year: base.year + 1, month: 1, day: 1 }
    : { year: base.year, month: base.month + 1, day: 1 };
}

function relativeDayLabel(target: DateOnly, today: DateOnly): string {
  const targetUtc = Date.UTC(target.year, target.month - 1, target.day);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  const diff = Math.round((targetUtc - todayUtc) / 86400000);
  if (diff === 0) return '今天';
  return diff > 0 ? `${diff}天后` : `${Math.abs(diff)}天前`;
}

function previewLabel(parts: DateOnly, today: DateOnly): string {
  return `${fullDateLabel(parts)} · ${relativeDayLabel(parts, today)}`;
}

function buildCalendarCells(year: number, month: number): CalendarCell[] {
  const firstWeekday = new Date(year, month - 1, 1, 12).getDay();
  const offset = (firstWeekday + 6) % 7;
  const start = new Date(year, month - 1, 1 - offset, 12);
  const cells: CalendarCell[] = [];
  for (let index = 0; index < 42; index += 1) {
    const value = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index, 12);
    const cell: DateOnly = { year: value.getFullYear(), month: value.getMonth() + 1, day: value.getDate() };
    cells.push({ ...cell, key: dateKey(cell), outside: cell.year !== year || cell.month !== month });
  }
  return cells;
}

function navigateDate(base: DateOnly, key: string, shiftKey: boolean): DateOnly {
  if (key === 'ArrowLeft') return addDaysOnly(base, -1);
  if (key === 'ArrowRight') return addDaysOnly(base, 1);
  if (key === 'ArrowUp') return addDaysOnly(base, -7);
  if (key === 'ArrowDown') return addDaysOnly(base, 7);
  if (key === 'PageUp') return addMonthsOnly(base, shiftKey ? -12 : -1);
  if (key === 'PageDown') return addMonthsOnly(base, shiftKey ? 12 : 1);
  if (key === 'Home' || key === 'End') {
    const offset = (weekdayIndex(base) + 6) % 7;
    return addDaysOnly(base, key === 'Home' ? -offset : 6 - offset);
  }
  return base;
}

function shortcutDate(kind: ShortcutKind, today: DateOnly): DateOnly {
  if (kind === 'today') return today;
  if (kind === 'tomorrow') return addDaysOnly(today, 1);
  if (kind === 'nextWeek') return addDaysOnly(today, 7);
  return nextMonthStart(today);
}

function readCssValue(name: string): string {
  if (typeof document === 'undefined' || typeof window === 'undefined') return '';
  const computed = window.getComputedStyle(document.documentElement).getPropertyValue(name);
  return (computed || document.documentElement.style.getPropertyValue(name)).trim();
}

function cssPx(name: string): number {
  const parsed = Number.parseFloat(readCssValue(name));
  return Number.isFinite(parsed) ? parsed : 0;
}

function cssDurationMs(name: string): number {
  const raw = readCssValue(name);
  if (!raw) return 0;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return 0;
  if (raw.endsWith('ms')) return parsed;
  if (raw.endsWith('s')) return parsed * 1000;
  return parsed;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 统一自定义日期 / 日期时间选择器：
 * - 受控字符串契约：date 为 YYYY-MM-DD，datetime 为 YYYY-MM-DDTHH:mm，空值为 ''；
 * - 触发器可直接键入合法格式，也可点击打开 Portal 月历浮层；
 * - 支持逐格悬停预览、年月快切、快捷日期、datetime 时间区、完整键盘与网格语义；
 * - 仅使用 React + TypeScript strict + lucide-react，不引入额外依赖。
 */
export function CustomDatePicker({
  value,
  onChange,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  placeholder,
  disabled = false,
  invalid = false,
  mode = 'date',
  size = 'md',
  clearable = true,
  className,
  id,
  title
}: CustomDatePickerProps): ReactElement {
  const baseId = useId();
  const dialogId = `${baseId}-dialog`;
  const inputId = id ?? `${baseId}-input`;
  const cellId = useCallback((key: string) => `${baseId}-day-${key}`, [baseId]);

  const today = useMemo(() => todayOnly(), []);
  const todayKey = dateKey(today);
  const parsedValue = useMemo(() => parseValue(value, mode), [value, mode]);
  const selectedKey = parsedValue ? dateKey(parsedValue) : null;
  const selectedTime = { hour: parsedValue?.hour ?? 9, minute: parsedValue?.minute ?? 0 };

  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const [view, setView] = useState<CalendarView>('days');
  const [viewYear, setViewYear] = useState(() => parsedValue?.year ?? today.year);
  const [viewMonth, setViewMonth] = useState(() => parsedValue?.month ?? today.month);
  const [quickYear, setQuickYear] = useState(() => parsedValue?.year ?? today.year);
  const [focusedKey, setFocusedKey] = useState(() => selectedKey ?? todayKey);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [gridFocused, setGridFocused] = useState(false);
  const [text, setText] = useState(() => formatDisplay(value, mode));
  const [localInvalid, setLocalInvalid] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerInputRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(false);
  const closeTimerRef = useRef(0);
  const editingRef = useRef(false);
  const suppressEditRef = useRef(false);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = 0;
    }
  }, []);

  useEffect(() => () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
  }, []);

  useEffect(() => {
    // 编辑态不因 value 刷新覆盖用户输入或移动光标；失焦 / 关闭时由 stopEditing 统一回显最新值。
    if (editingRef.current) return;
    setText(formatDisplay(value, mode));
    setLocalInvalid(false);
  }, [value, mode]);

  const startEditing = useCallback(() => {
    editingRef.current = true;
    setText(formatEditText(value, mode));
    requestAnimationFrame(() => {
      const input = triggerInputRef.current;
      if (input && document.activeElement === input) input.select();
    });
  }, [value, mode]);

  const stopEditing = useCallback(() => {
    editingRef.current = false;
    setText(formatDisplay(value, mode));
    setLocalInvalid(false);
  }, [value, mode]);

  const computePosition = useCallback((): PopoverPosition | null => {
    const trigger = rootRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    const gap = cssPx('--date-popover-gap');
    const margin = cssPx('--date-viewport-margin');
    const panelWidth = cssPx('--date-popover-width');
    const estimatedHeight = cssPx(mode === 'datetime'
      ? '--date-popover-datetime-estimated-height'
      : '--date-popover-estimated-height');

    const maxWidth = Math.max(0, viewportWidth - margin * 2);
    const width = maxWidth > 0 && panelWidth > 0 ? Math.min(panelWidth, maxWidth) : (panelWidth || rect.width);

    // 靠近右边缘时改为与触发器右边缘对齐，再夹在视口边距内。
    let left = rect.left;
    if (viewportWidth > 0 && left + width > viewportWidth - margin) left = rect.right - width;
    if (viewportWidth > 0) left = Math.max(margin, Math.min(left, viewportWidth - margin - width));

    const measuredHeight = popoverRef.current?.getBoundingClientRect().height ?? 0;
    const desiredHeight = measuredHeight > 0 ? measuredHeight : estimatedHeight;
    const spaceBelow = Math.max(0, viewportHeight - rect.bottom - gap - margin);
    const spaceAbove = Math.max(0, rect.top - gap - margin);
    const opensUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow;
    const available = opensUp ? spaceAbove : spaceBelow;
    const maxHeight = viewportHeight > 0 ? available : desiredHeight;

    return {
      left,
      width,
      maxHeight,
      placement: opensUp ? 'top' : 'bottom',
      top: opensUp ? undefined : rect.bottom + gap,
      bottom: opensUp ? viewportHeight - rect.top + gap : undefined
    };
  }, [mode]);

  const openPicker = useCallback((focusGrid: boolean) => {
    if (disabled) return;
    const current = parseValue(value, mode);
    const base: DateOnly = current ?? todayOnly();
    const key = dateKey(base);
    clearCloseTimer();
    openRef.current = true;
    setClosing(false);
    setOpen(true);
    setView('days');
    setViewYear(base.year);
    setViewMonth(base.month);
    setQuickYear(base.year);
    setFocusedKey(key);
    setHoveredKey(null);
    setGridFocused(focusGrid);
  }, [clearCloseTimer, disabled, mode, value]);

  const closePicker = useCallback((restoreFocus: boolean) => {
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);
    setGridFocused(false);
    setHoveredKey(null);
    if (restoreFocus) {
      suppressEditRef.current = true;
      triggerInputRef.current?.focus();
    }
    stopEditing();
    const duration = prefersReducedMotion() ? 0 : cssDurationMs('--date-duration-close');
    clearCloseTimer();
    if (duration <= 0) {
      setClosing(false);
      setPosition(null);
      return;
    }
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = 0;
      setClosing(false);
      setPosition(null);
    }, duration);
  }, [clearCloseTimer, stopEditing]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const update = () => setPosition(computePosition());
    update();
    window.addEventListener('resize', update);
    document.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('scroll', update, true);
    };
  }, [open, computePosition, view, mode]);

  useEffect(() => {
    if (!open) return undefined;
    const onOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && (rootRef.current?.contains(target) || popoverRef.current?.contains(target))) return;
      closePicker(false);
    };
    document.addEventListener('mousedown', onOutsideMouseDown, true);
    return () => document.removeEventListener('mousedown', onOutsideMouseDown, true);
  }, [open, closePicker]);

  useEffect(() => {
    if (disabled && open) closePicker(false);
  }, [disabled, open, closePicker]);

  useEffect(() => {
    if (!open || view !== 'days' || !gridFocused) return;
    const cell = document.getElementById(cellId(focusedKey));
    if (cell && document.activeElement !== cell) cell.focus();
  }, [open, view, gridFocused, focusedKey, viewYear, viewMonth, cellId, position]);

  const applyFocusedDate = useCallback((next: DateOnly) => {
    setFocusedKey(dateKey(next));
    setViewYear(next.year);
    setViewMonth(next.month);
    setView('days');
    setGridFocused(true);
  }, []);

  const chooseDate = useCallback((key: string) => {
    const date = parseDateKey(key);
    if (!date) return;
    setFocusedKey(key);
    setViewYear(date.year);
    setViewMonth(date.month);
    setQuickYear(date.year);
    if (mode === 'date') {
      if (value !== key) onChange(key);
      closePicker(true);
      return;
    }
    const existing = parseValue(value, 'datetime');
    const hour = existing?.hour ?? 9;
    const minute = existing?.minute ?? 0;
    const next = `${key}T${pad2(hour)}:${pad2(minute)}`;
    if (next !== value) onChange(next);
  }, [closePicker, mode, onChange, value]);

  const handleClear = useCallback(() => {
    setText('');
    setLocalInvalid(false);
    if (value !== '') onChange('');
    closePicker(true);
  }, [closePicker, onChange, value]);

  const handleShortcut = (kind: ShortcutKind | 'clear') => {
    if (kind === 'clear') {
      handleClear();
      return;
    }
    chooseDate(dateKey(shortcutDate(kind, todayOnly())));
  };

  const updateTime = (totalMinutes: number) => {
    const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
    const hour = Math.floor(wrapped / 60);
    const minute = wrapped % 60;
    const baseKey = selectedKey ?? focusedKey ?? todayKey;
    const next = `${baseKey}T${pad2(hour)}:${pad2(minute)}`;
    setFocusedKey(baseKey);
    if (next !== value) onChange(next);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    editingRef.current = true;
    const raw = event.target.value;
    setText(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      setLocalInvalid(false);
      if (value !== '') onChange('');
      return;
    }
    const parsed = parseValue(trimmed, mode);
    if (!parsed) {
      // 逐字输入未达到完整长度时不立即标红；完整长度仍不合法或按 Enter 提交时才标记错误。
      setLocalInvalid(trimmed.length >= completeInputLength(mode));
      return;
    }
    setLocalInvalid(false);
    const key = dateKey(parsed);
    setFocusedKey(key);
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
    setQuickYear(parsed.year);
    const canonical = formatCanonical(parsed, mode);
    if (canonical !== value) onChange(canonical);
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === 'Escape') {
      if (openRef.current) {
        event.preventDefault();
        event.stopPropagation();
        closePicker(true);
      }
      return;
    }
    const printable = key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    const eraseKey = key === 'Backspace' || key === 'Delete';
    if (!editingRef.current && (eraseKey || (printable && key !== ' '))) {
      event.preventDefault();
      editingRef.current = true;
      setLocalInvalid(false);
      if (!openRef.current) openPicker(false);
      if (eraseKey) {
        // 已有日期时，单次 Backspace/Delete 只切入编辑态并保留完整日期，不再瞬间清空或报红。
        const editable = value !== '' ? formatEditText(value, mode) : '';
        setText(editable);
        requestAnimationFrame(() => {
          const input = triggerInputRef.current;
          if (input && document.activeElement === input) {
            const caret = input.value.length;
            input.setSelectionRange(caret, caret);
          }
        });
        return;
      }
      // 数字等可打印字符：从该字符开始直接重输，受控值保持不变，输入完整前不标红。
      setText(key);
      requestAnimationFrame(() => {
        const input = triggerInputRef.current;
        if (input && document.activeElement === input) {
          const caret = input.value.length;
          input.setSelectionRange(caret, caret);
        }
      });
      return;
    }
    if (!openRef.current) {
      if (key === 'ArrowDown' || key === 'Enter' || key === ' ') {
        event.preventDefault();
        openPicker(true);
      }
      return;
    }
    if (key === 'Tab') {
      closePicker(false);
      return;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown'
      || key === 'PageUp' || key === 'PageDown' || key === 'Home' || key === 'End') {
      event.preventDefault();
      const current = parseDateKey(focusedKey) ?? parsedValue ?? todayOnly();
      applyFocusedDate(navigateDate(current, key, event.shiftKey));
      return;
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (!editingRef.current) {
        setGridFocused(true);
        return;
      }
      const typed = text.trim();
      const currentEdit = formatEditText(value, mode);
      if (typed && typed !== currentEdit) {
        const parsed = parseValue(typed, mode);
        if (parsed) {
          const canonical = formatCanonical(parsed, mode);
          if (canonical !== value) onChange(canonical);
          closePicker(true);
          return;
        }
        setLocalInvalid(true);
        return;
      }
      setGridFocused(true);
    }
  };

  const handleGridKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePicker(true);
      return;
    }
    if (key === 'Tab') {
      closePicker(false);
      return;
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      chooseDate(focusedKey);
      return;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown'
      || key === 'PageUp' || key === 'PageDown' || key === 'Home' || key === 'End') {
      event.preventDefault();
      const current = parseDateKey(focusedKey) ?? parsedValue ?? todayOnly();
      applyFocusedDate(navigateDate(current, key, event.shiftKey));
    }
  };

  const changeMonth = (delta: number) => {
    const targetMonth = addMonthsOnly({ year: viewYear, month: viewMonth, day: 1 }, delta);
    const day = Math.min(parseDateKey(focusedKey)?.day ?? 1, daysInMonth(targetMonth.year, targetMonth.month));
    const next = { year: targetMonth.year, month: targetMonth.month, day };
    setViewYear(next.year);
    setViewMonth(next.month);
    setFocusedKey(dateKey(next));
  };

  const handleCellMouseMove = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(hover: hover)').matches) return;
    const target = event.currentTarget;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100));
    target.style.setProperty('--date-sheen-x', `${x}%`);
    target.style.setProperty('--date-sheen-y', `${y}%`);
  };

  const handleCellMouseLeave = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.currentTarget.style.removeProperty('--date-sheen-x');
    event.currentTarget.style.removeProperty('--date-sheen-y');
  };

  const cells = useMemo(() => buildCalendarCells(viewYear, viewMonth), [viewYear, viewMonth]);
  const cellRows = useMemo(() => {
    const rows: CalendarCell[][] = [];
    for (let index = 0; index < cells.length; index += 7) rows.push(cells.slice(index, index + 7));
    return rows;
  }, [cells]);
  const quickYears = useMemo(() => {
    const start = quickYear - 5;
    return Array.from({ length: 12 }, (_, index) => start + index);
  }, [quickYear]);

  const previewParts = useMemo(() => {
    const target = hoveredKey ?? (gridFocused ? focusedKey : selectedKey);
    return target ? parseDateKey(target) : null;
  }, [hoveredKey, gridFocused, focusedKey, selectedKey]);
  const currentPreview = previewParts
    ? previewLabel(previewParts, today)
    : (mode === 'datetime' ? '选择日期和时间' : '选择一个日期');
  const previewKey = previewParts ? dateKey(previewParts) : '';

  const rendered = (open || closing) && position !== null;
  const popoverStyle: CSSProperties | undefined = position ? {
    left: `${position.left}px`,
    top: position.top !== undefined ? `${position.top}px` : undefined,
    bottom: position.bottom !== undefined ? `${position.bottom}px` : undefined,
    width: `${position.width}px`,
    maxHeight: `${position.maxHeight}px`
  } : undefined;

  const inputPlaceholder = placeholder ?? (mode === 'datetime' ? '选择日期时间' : '选择日期');
  const displayTitle = title ?? (value ? formatDisplay(value, mode) : undefined);
  const showClear = clearable && Boolean(value) && !disabled;
  const rootClassName = [
    'custom-date',
    className ?? ''
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={rootRef}
      className={rootClassName}
      data-size={size}
      data-mode={mode}
      data-open={open ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      data-invalid={invalid || localInvalid ? 'true' : undefined}
    >
      <div className="custom-date-control">
        <input
          ref={triggerInputRef}
          id={inputId}
          className="custom-date-input"
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={dialogId}
          aria-autocomplete="none"
          aria-invalid={invalid || localInvalid || undefined}
          value={text}
          placeholder={inputPlaceholder}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          title={displayTitle}
          data-value={value}
          onFocus={() => {
            if (suppressEditRef.current) {
              suppressEditRef.current = false;
              editingRef.current = false;
            }
          }}
          onBlur={() => {
            suppressEditRef.current = false;
            stopEditing();
          }}
          onChange={handleInputChange}
          onClick={() => {
            if (!openRef.current) openPicker(false);
          }}
          onDoubleClick={() => {
            if (disabled) return;
            if (!openRef.current) openPicker(false);
            startEditing();
          }}
          onKeyDown={handleInputKeyDown}
        />
        {showClear && (
          <button
            type="button"
            className="custom-date-clear"
            aria-label={`清空${ariaLabel}`}
            title="清除"
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => { event.stopPropagation(); handleClear(); }}
          >
            <X aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="custom-date-icon"
          aria-label={`打开${ariaLabel}日历`}
          title="打开日历"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            if (openRef.current) closePicker(true);
            else openPicker(true);
          }}
        >
          <Calendar aria-hidden="true" />
        </button>
      </div>

      {rendered && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          id={dialogId}
          className="custom-date-popover"
          role="dialog"
          aria-label={`${ariaLabel}选择器`}
          data-mode={mode}
          data-view={view}
          data-placement={position.placement}
          data-closing={closing ? 'true' : undefined}
          aria-hidden={closing || undefined}
          style={popoverStyle}
        >
          <div className="custom-date-header">
            {view === 'days' ? (
              <>
                <IconTooltipButton className="custom-date-nav" label="上个月" onClick={() => changeMonth(-1)}>
                  <ChevronLeft aria-hidden="true" />
                </IconTooltipButton>
                <button
                  type="button"
                  className="custom-date-title"
                  aria-label={`切换年月快速选择，当前 ${viewYear}年${viewMonth}月`}
                  onClick={() => { setQuickYear(viewYear); setView('quick'); }}
                >
                  {viewYear}年{viewMonth}月
                </button>
                <IconTooltipButton className="custom-date-nav" label="下个月" onClick={() => changeMonth(1)}>
                  <ChevronRight aria-hidden="true" />
                </IconTooltipButton>
              </>
            ) : (
              <>
                <IconTooltipButton className="custom-date-nav" label="上一年" onClick={() => setQuickYear(quickYear - 1)}>
                  <ChevronLeft aria-hidden="true" />
                </IconTooltipButton>
                <button
                  type="button"
                  className="custom-date-title"
                  aria-label={`返回月历，${quickYear}年`}
                  onClick={() => setView('days')}
                >
                  {quickYear}年
                </button>
                <IconTooltipButton className="custom-date-nav" label="下一年" onClick={() => setQuickYear(quickYear + 1)}>
                  <ChevronRight aria-hidden="true" />
                </IconTooltipButton>
              </>
            )}
          </div>

          {view === 'days' ? (
            <>
              <div className="custom-date-weekdays" aria-hidden="true">
                {WEEKDAY_SHORT.map((name) => <span key={name} className="custom-date-weekday">{name}</span>)}
              </div>
              <div
                className="custom-date-grid"
                role="grid"
                aria-label={`${ariaLabel}，${viewYear}年${viewMonth}月`}
                onKeyDown={handleGridKeyDown}
                onMouseLeave={() => setHoveredKey(null)}
              >
                {cellRows.map((row, rowIndex) => (
                  <div key={rowIndex} role="row" className="custom-date-row">
                    {row.map((cell) => {
                      const isSelected = selectedKey === cell.key;
                      const isToday = todayKey === cell.key;
                      return (
                        <button
                          key={cell.key}
                          id={cellId(cell.key)}
                          type="button"
                          role="gridcell"
                          className="custom-date-day"
                          aria-selected={isSelected}
                          aria-current={isToday ? 'date' : undefined}
                          aria-label={fullDateLabel(cell)}
                          tabIndex={cell.key === focusedKey ? 0 : -1}
                          data-date={cell.key}
                          data-outside={cell.outside ? 'true' : undefined}
                          data-today={isToday ? 'true' : undefined}
                          data-selected={isSelected ? 'true' : undefined}
                          onClick={() => chooseDate(cell.key)}
                          onMouseEnter={() => setHoveredKey(cell.key)}
                          onMouseMove={handleCellMouseMove}
                          onMouseLeave={handleCellMouseLeave}
                          onFocus={() => {
                            setGridFocused(true);
                            setFocusedKey(cell.key);
                          }}
                        >
                          <span className="custom-date-day-number">{cell.day}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="custom-date-quick">
              <div className="custom-date-quick-section">
                <span className="custom-date-quick-label">年份</span>
                <div className="custom-date-quick-grid custom-date-quick-years" role="group" aria-label="快速选择年份">
                  {quickYears.map((year) => (
                    <button
                      key={year}
                      type="button"
                      className="custom-date-quick-year"
                      aria-pressed={year === quickYear}
                      data-selected={year === quickYear ? 'true' : undefined}
                      onClick={() => setQuickYear(year)}
                    >
                      {year}年
                    </button>
                  ))}
                </div>
              </div>
              <div className="custom-date-quick-section">
                <span className="custom-date-quick-label">月份</span>
                <div className="custom-date-quick-grid custom-date-quick-months" role="group" aria-label="快速选择月份">
                  {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
                    <button
                      key={month}
                      type="button"
                      className="custom-date-quick-month"
                      aria-pressed={quickYear === viewYear && month === viewMonth}
                      data-selected={quickYear === viewYear && month === viewMonth ? 'true' : undefined}
                      onClick={() => {
                        const day = Math.min(
                          parseDateKey(focusedKey)?.day ?? 1,
                          daysInMonth(quickYear, month)
                        );
                        setViewYear(quickYear);
                        setViewMonth(month);
                        setFocusedKey(dateKey({ year: quickYear, month, day }));
                        setView('days');
                        setGridFocused(true);
                      }}
                    >
                      {month}月
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="custom-date-preview" data-preview={previewKey}>
            {currentPreview}
          </div>

          <div className="custom-date-shortcuts" role="group" aria-label="快捷日期">
            <button type="button" className="custom-date-shortcut" onClick={() => handleShortcut('today')}>今天</button>
            <button type="button" className="custom-date-shortcut" onClick={() => handleShortcut('tomorrow')}>明天</button>
            <button type="button" className="custom-date-shortcut" onClick={() => handleShortcut('nextWeek')}>下周</button>
            <button type="button" className="custom-date-shortcut" onClick={() => handleShortcut('nextMonthStart')}>下月初</button>
            <button
              type="button"
              className="custom-date-shortcut custom-date-shortcut-clear"
              disabled={!value}
              onClick={() => handleShortcut('clear')}
            >
              清除
            </button>
          </div>

          {mode === 'datetime' && (
            <div className="custom-date-time">
              <div className="custom-date-time-row">
                <span className="custom-date-time-label">时间</span>
                <div className="custom-date-time-clock" role="group" aria-label="调整时间">
                  <div className="custom-date-time-stepper">
                    <button
                      type="button"
                      className="custom-date-time-step"
                      aria-label="小时减一"
                      title="减 1 小时"
                      onClick={() => updateTime(selectedTime.hour * 60 + selectedTime.minute - 60)}
                    >
                      <Minus aria-hidden="true" />
                    </button>
                    <span className="custom-date-time-value" aria-label={`当前小时 ${pad2(selectedTime.hour)}`}>
                      {pad2(selectedTime.hour)}
                    </span>
                    <button
                      type="button"
                      className="custom-date-time-step"
                      aria-label="小时加一"
                      title="加 1 小时"
                      onClick={() => updateTime(selectedTime.hour * 60 + selectedTime.minute + 60)}
                    >
                      <Plus aria-hidden="true" />
                    </button>
                  </div>
                  <span className="custom-date-time-colon" aria-hidden="true">:</span>
                  <div className="custom-date-time-stepper">
                    <button
                      type="button"
                      className="custom-date-time-step"
                      aria-label="分钟减五"
                      title="减 5 分钟"
                      onClick={() => updateTime(selectedTime.hour * 60 + selectedTime.minute - 5)}
                    >
                      <Minus aria-hidden="true" />
                    </button>
                    <span className="custom-date-time-value" aria-label={`当前分钟 ${pad2(selectedTime.minute)}`}>
                      {pad2(selectedTime.minute)}
                    </span>
                    <button
                      type="button"
                      className="custom-date-time-step"
                      aria-label="分钟加五"
                      title="加 5 分钟"
                      onClick={() => updateTime(selectedTime.hour * 60 + selectedTime.minute + 5)}
                    >
                      <Plus aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <button type="button" className="custom-date-confirm" onClick={() => closePicker(true)}>确定</button>
              </div>
              <div className="custom-date-time-presets" role="group" aria-label="常用时段">
                {TIME_PRESETS.map((total) => {
                  const hour = Math.floor(total / 60);
                  const minute = total % 60;
                  const active = Boolean(parsedValue) && selectedTime.hour === hour && selectedTime.minute === minute;
                  return (
                    <button
                      key={total}
                      type="button"
                      className="custom-date-time-preset"
                      aria-pressed={active}
                      data-active={active ? 'true' : undefined}
                      onClick={() => updateTime(total)}
                    >
                      {pad2(hour)}:{pad2(minute)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}