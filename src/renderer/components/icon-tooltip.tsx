import {
  type ButtonHTMLAttributes,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react';

/** 悬停约 500ms 后出现；键盘聚焦立即出现。 */
export const ICON_TOOLTIP_DELAY_MS = 500;
const VIEWPORT_MARGIN = 8;
const TOOLTIP_GAP = 6;
const FALLBACK_WIDTH = 120;
const FALLBACK_HEIGHT = 26;

let activeTooltipClose: (() => void) | null = null;

type InputModality = 'keyboard' | 'pointer';
let inputModality: InputModality = 'keyboard';

if (typeof window !== 'undefined') {
  // 记录最近一次输入方式：只有键盘聚焦才立即显示提示，鼠标点击或弹窗程序化聚焦不弹提示。
  window.addEventListener('pointerdown', () => { inputModality = 'pointer'; }, true);
  window.addEventListener('mousedown', () => { inputModality = 'pointer'; }, true);
  window.addEventListener('keydown', () => { inputModality = 'keyboard'; }, true);
}

type Placement = 'top' | 'bottom';

interface TooltipPosition {
  left: number;
  top: number;
  placement: Placement;
}

export interface IconTooltipButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title' | 'aria-label'> {
  /** 可访问名称（写入 aria-label，并在无可见文字时作为无障碍名称）。 */
  label: string;
  /** 浮层显示文字，默认与 label 相同；用于 label 含对象名称而浮层需要更短的场景。 */
  tooltip?: string;
  children: ReactNode;
}

/**
 * 纯图标按钮的统一延迟提示：
 * - 悬停约 500ms 后出现，键盘聚焦立即出现；
 * - 触发按钮保留 aria-label（无障碍名称），不再承载原生 title，避免双提示；
 * - 卡片位于触发器子树内但不嵌进 <button>，role="tooltip" 并通过 aria-describedby 关联；
 * - position: fixed + 8px 视口夹取与上下翻转，pointer-events: none，全局最多一张；
 * - Esc 仅关闭提示并阻止继续传播，不关闭外层对话框或抽屉。
 */
export function IconTooltipButton({
  label,
  tooltip,
  children,
  className,
  onClick,
  onFocus,
  onBlur,
  onMouseEnter,
  onMouseLeave,
  onKeyDown,
  type = 'button',
  ...rest
}: IconTooltipButtonProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<TooltipPosition | null>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<number | undefined>(undefined);
  const openSourceRef = useRef<'hover' | 'focus' | null>(null);
  const closeRef = useRef<() => void>(() => undefined);
  const rawId = useId();
  const cardId = `icon-tooltip-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const text = (tooltip ?? label).trim() || label;

  const clearHoverTimer = useCallback((): void => {
    if (hoverTimerRef.current !== undefined) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = undefined;
    }
  }, []);

  const close = useCallback((): void => {
    clearHoverTimer();
    openSourceRef.current = null;
    setOpen(false);
    setPosition(null);
    if (activeTooltipClose === closeRef.current) activeTooltipClose = null;
  }, [clearHoverTimer]);
  closeRef.current = close;

  const openTooltip = useCallback((source: 'hover' | 'focus'): void => {
    clearHoverTimer();
    if (activeTooltipClose && activeTooltipClose !== closeRef.current) activeTooltipClose();
    activeTooltipClose = closeRef.current;
    // 键盘聚焦打开的提示由失焦 / Esc / 外部点击关闭；悬停打开的提示必须在鼠标移出时关闭。
    if (source === 'focus') openSourceRef.current = 'focus';
    else if (openSourceRef.current === null) openSourceRef.current = 'hover';
    setOpen(true);
  }, [clearHoverTimer]);

  // 卸载（切换视图 / 会话等）时清理计时器并释放全局单例。
  useEffect(() => () => {
    if (hoverTimerRef.current !== undefined) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = undefined;
    }
    if (activeTooltipClose === closeRef.current) activeTooltipClose = null;
  }, []);

  // 文本或按钮身份变化时收起旧提示，避免残留上一动作的说明。
  useEffect(() => {
    close();
  }, [text, label, close]);

  const computePosition = useCallback((): void => {
    const anchor = anchorRef.current;
    const card = cardRef.current;
    if (!anchor || !card) return;
    const triggerRect = anchor.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const cardWidth = cardRect.width > 0 ? cardRect.width : FALLBACK_WIDTH;
    const cardHeight = cardRect.height > 0 ? cardRect.height : FALLBACK_HEIGHT;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1280;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800;
    const centered = triggerRect.left + triggerRect.width / 2 - cardWidth / 2;
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - cardWidth - VIEWPORT_MARGIN);
    const left = Math.min(Math.max(centered, VIEWPORT_MARGIN), maxLeft);

    const spaceBelow = viewportHeight - triggerRect.bottom - TOOLTIP_GAP - VIEWPORT_MARGIN;
    const spaceAbove = triggerRect.top - TOOLTIP_GAP - VIEWPORT_MARGIN;
    let placement: Placement = 'bottom';
    if (spaceBelow < cardHeight && spaceAbove > spaceBelow) placement = 'top';
    const rawTop = placement === 'bottom' ? triggerRect.bottom + TOOLTIP_GAP : triggerRect.top - TOOLTIP_GAP - cardHeight;
    const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - cardHeight - VIEWPORT_MARGIN);
    const top = Math.min(Math.max(rawTop, VIEWPORT_MARGIN), maxTop);

    setPosition((previous) => {
      if (previous && previous.left === left && previous.top === top && previous.placement === placement) return previous;
      return { left, top, placement };
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    computePosition();
    const onViewportChange = () => computePosition();
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, text, computePosition]);

  // 打开期间的全局关闭路径：Esc（仅关闭提示）、点击外部 / 其他图标。
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const handleOutside = (event: Event): void => {
      const anchor = anchorRef.current;
      if (anchor && event.target instanceof Node && anchor.contains(event.target)) return;
      close();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('pointerdown', handleOutside, true);
    document.addEventListener('mousedown', handleOutside, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('pointerdown', handleOutside, true);
      document.removeEventListener('mousedown', handleOutside, true);
    };
  }, [open, close]);

  const handleMouseEnter = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = undefined;
      openTooltip('hover');
    }, ICON_TOOLTIP_DELAY_MS);
    onMouseEnter?.(event);
  };

  const handleMouseLeave = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    clearHoverTimer();
    if (openSourceRef.current === 'hover' || document.activeElement !== buttonRef.current) close();
    onMouseLeave?.(event);
  };

  const handleFocus = (event: ReactFocusEvent<HTMLButtonElement>): void => {
    clearHoverTimer();
    if (inputModality === 'keyboard') openTooltip('focus');
    onFocus?.(event);
  };

  const handleBlur = (event: ReactFocusEvent<HTMLButtonElement>): void => {
    const next = event.relatedTarget;
    if (!next || !anchorRef.current?.contains(next)) close();
    onBlur?.(event);
  };

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    close();
    onClick?.(event);
  };

  return (
    <span ref={anchorRef} className="icon-tooltip-anchor">
      <button
        {...rest}
        ref={buttonRef}
        type={type}
        className={className}
        aria-label={label}
        aria-describedby={open ? cardId : undefined}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onClick={handleClick}
        onKeyDown={onKeyDown}
      >
        {children}
      </button>
      {open && (
        <div
          ref={cardRef}
          id={cardId}
          role="tooltip"
          className="icon-tooltip-card"
          data-placement={position?.placement ?? 'bottom'}
          style={{
            left: position?.left ?? 0,
            top: position?.top ?? 0,
            visibility: position ? 'visible' : 'hidden'
          }}
        >
          {text}
        </div>
      )}
    </span>
  );
}
