import {
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react';

export interface CitationCardData {
  typeLabel: string;
  title?: string | null;
  caseName?: string | null;
  locator?: string | null;
  excerpt?: string | null;
}

interface CitationTriggerProps {
  card: CitationCardData;
  className?: string;
  onActivate(): void;
  resetKey?: string | number;
  children: ReactNode;
}

interface CardPosition {
  left: number;
  top: number;
  placement: 'top' | 'bottom';
}

const HOVER_DELAY_MS = 150;
const VIEWPORT_MARGIN = 8;
const CARD_GAP = 8;
const FALLBACK_CARD_WIDTH = 320;
const FALLBACK_CARD_HEIGHT = 164;

let activeCitationClose: (() => void) | null = null;

function compact(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

export function CitationTrigger({ card, className, onActivate, resetKey, children }: CitationTriggerProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CardPosition | null>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<number | undefined>(undefined);
  const openRef = useRef(false);
  const cardId = `citation-card-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  openRef.current = open;

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== undefined) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = undefined;
    }
  }, []);

  const close = useCallback(() => {
    clearHoverTimer();
    openRef.current = false;
    if (activeCitationClose === close) activeCitationClose = null;
    setOpen(false);
    setPosition(null);
  }, [clearHoverTimer]);

  const openCard = useCallback(() => {
    clearHoverTimer();
    if (openRef.current) return;
    if (activeCitationClose && activeCitationClose !== close) activeCitationClose();
    activeCitationClose = close;
    openRef.current = true;
    setPosition(null);
    setOpen(true);
  }, [clearHoverTimer, close]);

  useEffect(() => () => {
    clearHoverTimer();
    if (activeCitationClose === close) activeCitationClose = null;
  }, [clearHoverTimer, close]);

  // 切换会话、重建索引或来源变化时关闭卡片并清理悬停计时器。
  useEffect(() => {
    close();
  }, [resetKey, card.typeLabel, card.title, card.caseName, card.locator, card.excerpt, close]);

  useEffect(() => {
    if (!open) return undefined;
    const onDocumentPointerDown = (event: PointerEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) close();
    };
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    window.addEventListener('keydown', onDocumentKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
      window.removeEventListener('keydown', onDocumentKeyDown, true);
    };
  }, [open, close]);

  const updatePosition = useCallback(() => {
    const button = buttonRef.current;
    const cardElement = cardRef.current;
    if (!button || !cardElement) return;
    const triggerRect = button.getBoundingClientRect();
    const cardRect = cardElement.getBoundingClientRect();
    const cardWidth = cardRect.width > 0 ? cardRect.width : FALLBACK_CARD_WIDTH;
    const cardHeight = cardRect.height > 0 ? cardRect.height : FALLBACK_CARD_HEIGHT;
    const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth;
    const viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight;
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - cardWidth - VIEWPORT_MARGIN);
    const left = Math.min(Math.max(triggerRect.left, VIEWPORT_MARGIN), maxLeft);
    const spaceBelow = viewportHeight - triggerRect.bottom - CARD_GAP - VIEWPORT_MARGIN;
    const spaceAbove = triggerRect.top - CARD_GAP - VIEWPORT_MARGIN;
    let placement: CardPosition['placement'] = 'bottom';
    let top = triggerRect.bottom + CARD_GAP;
    if (spaceBelow < cardHeight && spaceAbove > spaceBelow) {
      placement = 'top';
      top = triggerRect.top - CARD_GAP - cardHeight;
    }
    top = Math.min(Math.max(top, VIEWPORT_MARGIN), Math.max(VIEWPORT_MARGIN, viewportHeight - cardHeight - VIEWPORT_MARGIN));
    setPosition((current) => current && current.left === left && current.top === top && current.placement === placement ? current : { left, top, placement });
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    updatePosition();
    const frame = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition, card.typeLabel, card.title, card.caseName, card.locator, card.excerpt]);

  const scheduleHoverOpen = () => {
    if (openRef.current) return;
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = undefined;
      openCard();
    }, HOVER_DELAY_MS);
  };

  const handleMouseLeave = () => {
    clearHoverTimer();
    if (document.activeElement !== buttonRef.current) close();
  };

  const handleFocus = () => {
    clearHoverTimer();
    openCard();
  };

  const handleBlur = (event: ReactFocusEvent<HTMLButtonElement>) => {
    if (!anchorRef.current?.contains(event.relatedTarget as Node | null)) close();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape' && openRef.current) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  const handleClick = () => {
    close();
    onActivate();
  };

  const title = compact(card.title) || '本次发送来源';
  const meta = [compact(card.caseName), compact(card.locator)].filter(Boolean).join(' · ');
  const excerpt = compact(card.excerpt);

  return <span ref={anchorRef} className="citation-anchor">
    <button
      ref={buttonRef}
      type="button"
      className={className}
      aria-describedby={open ? cardId : undefined}
      aria-haspopup="true"
      onMouseEnter={scheduleHoverOpen}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      onClick={handleClick}
    >{children}</button>
    {open && <div
      ref={cardRef}
      id={cardId}
      role="tooltip"
      className="citation-card"
      data-placement={position?.placement ?? 'bottom'}
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position ? 'visible' : 'hidden'
      }}
    >
      <div className="citation-card-heading">
        <span className="citation-card-type">{compact(card.typeLabel) || '本次发送来源'}</span>
        <strong>{title}</strong>
      </div>
      {meta && <p className="citation-card-meta">{meta}</p>}
      {excerpt && <blockquote className="citation-card-excerpt">{excerpt}</blockquote>}
      <p className="citation-card-foot">本次发送来源 · 点击打开原文</p>
    </div>}
  </span>;
}
