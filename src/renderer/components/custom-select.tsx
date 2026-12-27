import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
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
import { Check, ChevronDown } from 'lucide-react';

export interface CustomSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export type CustomSelectOptionInput = string | CustomSelectOption;
export type CustomSelectSize = 'md' | 'sm' | 'xs';

export interface CustomSelectProps {
  value: string;
  onChange(value: string): void;
  options: ReadonlyArray<CustomSelectOptionInput>;
  'aria-label': string;
  'aria-describedby'?: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  size?: CustomSelectSize;
  className?: string;
  id?: string;
  title?: string;
  emptyText?: string;
}

interface PopoverPosition {
  left: number;
  minWidth: number;
  maxWidth: number;
  maxHeight: number;
  placement: 'top' | 'bottom';
  top?: number;
  bottom?: number;
}

function normalizeOptions(options: ReadonlyArray<CustomSelectOptionInput>): CustomSelectOption[] {
  return options.map((option) => (typeof option === 'string' ? { value: option, label: option } : option));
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

function firstEnabled(options: CustomSelectOption[], from: number): number {
  for (let index = from; index < options.length; index += 1) {
    if (!options[index]?.disabled) return index;
  }
  return -1;
}

function lastEnabled(options: CustomSelectOption[], from: number): number {
  for (let index = from; index >= 0; index -= 1) {
    if (!options[index]?.disabled) return index;
  }
  return -1;
}

function enabledFrom(options: CustomSelectOption[], start: number, step: 1 | -1): number {
  for (let index = start; index >= 0 && index < options.length; index += step) {
    if (!options[index]?.disabled) return index;
  }
  return -1;
}

/**
 * 通用自定义选择控件：
 * - 触发器为 button[role=combobox]，展开浮层经 Portal 渲染到 body 并按视口边界翻转/对齐；
 * - 支持鼠标、Enter/Space、方向键、Home/End、Escape、type-ahead 与外部点击关闭；
 * - 仅使用 React + TypeScript strict + lucide-react，不引入额外依赖。
 */
export function CustomSelect({
  value,
  onChange,
  options,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  placeholder,
  disabled = false,
  invalid = false,
  size = 'md',
  className,
  id,
  title,
  emptyText = '暂无可选项'
}: CustomSelectProps): ReactElement {
  const normalized = useMemo(() => normalizeOptions(options), [options]);
  const selectedIndex = normalized.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? normalized[selectedIndex] : undefined;
  const displayText = selected ? selected.label : placeholder ?? '';
  const isPlaceholder = !selected;

  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const triggerId = id ?? `${baseId}-trigger`;
  const optionId = useCallback((index: number) => `${baseId}-option-${index}`, [baseId]);

  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  const closeTimerRef = useRef(0);
  const typedRef = useRef<{ text: string; key: string; timer: number }>({ text: '', key: '', timer: 0 });

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = 0;
    }
  }, []);

  useEffect(() => () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    if (typedRef.current.timer) window.clearTimeout(typedRef.current.timer);
  }, []);

  const computePosition = useCallback((): PopoverPosition | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    const gap = cssPx('--select-popover-gap');
    const margin = cssPx('--select-viewport-margin');
    const maxHeightToken = cssPx('--select-popover-max-height');
    const minWidthToken = cssPx('--select-popover-min-width');
    const optionHeight = cssPx('--select-option-height');
    const popoverPadding = cssPx('--select-popover-padding');

    const maxWidthLimit = Math.max(0, viewportWidth - margin * 2);
    const naturalMinWidth = Math.max(rect.width, minWidthToken);
    const maxWidth = maxWidthLimit > 0 ? maxWidthLimit : naturalMinWidth;
    const minWidth = Math.min(naturalMinWidth, maxWidth);
    // 浮层宽度按内容放宽（CSS width: max-content，受 max-width 约束），
    // 定位时优先采用已测得的实际渲染宽度，尚未测得时退回触发器最小宽度以避免越界。
    const width = measuredWidth !== null && measuredWidth > 0
      ? Math.min(Math.max(measuredWidth, minWidth), maxWidth)
      : minWidth;

    // 靠近右边缘时改为与触发器右边缘对齐，再夹在视口边距内。
    let left = rect.left;
    if (viewportWidth > 0 && left + width > viewportWidth - margin) left = rect.right - width;
    if (viewportWidth > 0) left = Math.max(margin, Math.min(left, viewportWidth - margin - width));

    const spaceBelow = viewportHeight - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const estimatedHeight = normalized.length * optionHeight + popoverPadding * 2;
    const heightCap = maxHeightToken > 0 ? maxHeightToken : Math.max(spaceBelow, spaceAbove);
    const desiredHeight = Math.min(estimatedHeight, heightCap);
    const opensUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow;
    const available = Math.max(0, opensUp ? spaceAbove : spaceBelow);
    const maxHeight = Math.min(heightCap, available);

    return {
      left,
      minWidth,
      maxWidth,
      maxHeight,
      placement: opensUp ? 'top' : 'bottom',
      top: opensUp ? undefined : rect.bottom + gap,
      bottom: opensUp ? viewportHeight - rect.top + gap : undefined
    };
  }, [measuredWidth, normalized.length]);

  const openList = useCallback((preferredIndex?: number) => {
    if (disabled) return;
    clearCloseTimer();
    openRef.current = true;
    setClosing(false);
    setMeasuredWidth(null);
    setOpen(true);
    const fallback = selectedIndex >= 0 && !normalized[selectedIndex]?.disabled
      ? selectedIndex
      : firstEnabled(normalized, 0);
    setHighlighted(preferredIndex ?? fallback);
  }, [clearCloseTimer, disabled, normalized, selectedIndex]);

  const closeList = useCallback((restoreFocus: boolean) => {
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
    const duration = prefersReducedMotion() ? 0 : cssDurationMs('--dur-select-close');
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
  }, [clearCloseTimer]);

  const chooseOption = useCallback((index: number) => {
    const option = normalized[index];
    if (!option || option.disabled) return;
    if (option.value !== value) onChange(option.value);
    closeList(true);
  }, [closeList, normalized, onChange, value]);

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
  }, [open, computePosition, normalized.length]);

  // 浮层按 max-content 渲染后读取实际宽度，供定位与右边缘对齐/视口夹取使用。
  useLayoutEffect(() => {
    if (!open || !position) return;
    const popover = popoverRef.current;
    if (!popover) return;
    const measured = popover.getBoundingClientRect().width;
    if (measured > 0 && (measuredWidth === null || Math.abs(measured - measuredWidth) > 0.5)) {
      setMeasuredWidth(measured);
    }
  }, [open, position, measuredWidth]);

  useEffect(() => {
    if (!open) return undefined;
    const onOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && (triggerRef.current?.contains(target) || popoverRef.current?.contains(target))) return;
      closeList(false);
    };
    document.addEventListener('mousedown', onOutsideMouseDown, true);
    return () => document.removeEventListener('mousedown', onOutsideMouseDown, true);
  }, [open, closeList]);

  useEffect(() => {
    if (disabled && open) closeList(false);
  }, [disabled, open, closeList]);

  useEffect(() => {
    if (!open || highlighted < 0) return;
    const element = document.getElementById(optionId(highlighted));
    element?.scrollIntoView?.({ block: 'nearest' });
  }, [open, highlighted, optionId]);

  const typeahead = (key: string): boolean => {
    if (key.length !== 1 || key === ' ') return false;
    const state = typedRef.current;
    if (state.timer) window.clearTimeout(state.timer);
    const buffer = state.key === key ? key : state.text + key;
    state.text = buffer;
    state.key = key;
    state.timer = window.setTimeout(() => {
      typedRef.current = { text: '', key: '', timer: 0 };
    }, 500);
    const query = buffer.toLowerCase();
    const start = buffer.length === 1 && highlighted >= 0 ? highlighted + 1 : 0;
    let match = -1;
    for (let offset = 0; offset < normalized.length; offset += 1) {
      const index = ((start + offset) % normalized.length + normalized.length) % normalized.length;
      const option = normalized[index];
      if (!option || option.disabled) continue;
      if (option.label.toLowerCase().startsWith(query)) { match = index; break; }
    }
    if (match < 0 && buffer.length > 1) {
      for (let offset = 0; offset < normalized.length; offset += 1) {
        const index = ((start + offset) % normalized.length + normalized.length) % normalized.length;
        const option = normalized[index];
        if (!option || option.disabled) continue;
        if (option.label.toLowerCase().startsWith(key.toLowerCase())) { match = index; break; }
      }
    }
    if (match < 0) return false;
    if (!open) openList(match);
    else setHighlighted(match);
    return true;
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (!open) {
      if (key === 'Enter' || key === ' ' || key === 'ArrowDown') {
        event.preventDefault();
        openList();
        return;
      }
      if (key === 'ArrowUp') {
        event.preventDefault();
        openList(lastEnabled(normalized, normalized.length - 1));
        return;
      }
      if (key === 'Home' || key === 'End') {
        event.preventDefault();
        openList(key === 'Home'
          ? firstEnabled(normalized, 0)
          : lastEnabled(normalized, normalized.length - 1));
        return;
      }
      if (!event.ctrlKey && !event.metaKey && !event.altKey && typeahead(key)) event.preventDefault();
      return;
    }
    if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeList(true);
      return;
    }
    if (key === 'Tab') {
      closeList(false);
      return;
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (highlighted >= 0) chooseOption(highlighted);
      return;
    }
    if (key === 'ArrowDown') {
      event.preventDefault();
      const next = enabledFrom(normalized, highlighted + 1, 1);
      if (next >= 0) setHighlighted(next);
      return;
    }
    if (key === 'ArrowUp') {
      event.preventDefault();
      const previous = highlighted < 0
        ? lastEnabled(normalized, normalized.length - 1)
        : enabledFrom(normalized, highlighted - 1, -1);
      if (previous >= 0) setHighlighted(previous);
      return;
    }
    if (key === 'Home') {
      event.preventDefault();
      const first = firstEnabled(normalized, 0);
      if (first >= 0) setHighlighted(first);
      return;
    }
    if (key === 'End') {
      event.preventDefault();
      const last = lastEnabled(normalized, normalized.length - 1);
      if (last >= 0) setHighlighted(last);
      return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && typeahead(key)) event.preventDefault();
  };

  const handleTriggerClick = () => {
    if (disabled) return;
    if (open) closeList(false);
    else openList();
  };

  const rendered = (open || closing) && position !== null;
  const popoverStyle: CSSProperties | undefined = position ? {
    left: `${position.left}px`,
    top: position.top !== undefined ? `${position.top}px` : undefined,
    bottom: position.bottom !== undefined ? `${position.bottom}px` : undefined,
    minWidth: `${position.minWidth}px`,
    maxWidth: `${position.maxWidth}px`,
    width: 'max-content',
    maxHeight: `${position.maxHeight}px`
  } : undefined;

  return (
    <div
      className={className ? `custom-select ${className}` : 'custom-select'}
      data-size={size}
      data-open={open ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      data-invalid={invalid ? 'true' : undefined}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className="custom-select-trigger"
        role="combobox"
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={open && highlighted >= 0 ? optionId(highlighted) : undefined}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        title={title ?? (isPlaceholder ? undefined : displayText)}
        data-value={value}
        onClick={handleTriggerClick}
        onKeyDown={handleKeyDown}
      >
        <span className="custom-select-value" data-placeholder={isPlaceholder ? 'true' : undefined}>
          {isPlaceholder ? (placeholder ?? '请选择') : displayText}
        </span>
        <ChevronDown className="custom-select-chevron" aria-hidden="true" />
      </button>
      {rendered && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          id={listboxId}
          className="custom-select-popover"
          role="listbox"
          aria-label={ariaLabel}
          data-placement={position.placement}
          data-closing={closing ? 'true' : undefined}
          aria-hidden={closing || undefined}
          style={popoverStyle}
        >
          {normalized.length === 0 ? (
            <div className="custom-select-empty" role="presentation">{emptyText}</div>
          ) : normalized.map((option, index) => {
            const isSelected = option.value === value;
            const isActive = index === highlighted && !closing;
            return (
              <div
                key={`${option.value}-${index}`}
                id={optionId(index)}
                role="option"
                className="custom-select-option"
                aria-selected={isSelected}
                aria-disabled={option.disabled || undefined}
                data-active={isActive ? 'true' : undefined}
                title={option.label}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => { if (!option.disabled && !closing) setHighlighted(index); }}
                onClick={() => { if (!closing) chooseOption(index); }}
              >
                <span className="custom-select-check" aria-hidden="true">{isSelected && <Check />}</span>
                <span className="custom-select-option-label">{option.label}</span>
              </div>
            );
          })}
        </div>,
        document.body
      )}
    </div>
  );
}