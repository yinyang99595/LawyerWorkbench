import { type AnimationEvent, type CSSProperties, type ReactElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { LiquidMetalTitle } from './liquid-metal-title';

export type NavIconKind = 'dashboard' | 'briefcase' | 'users' | 'file' | 'folder' | 'calendar' | 'settings';

export interface SidebarNavItem {
  id: NavIconKind;
  label: string;
  active: boolean;
  onActivate(): void;
  title?: string;
}

interface SidebarNavProps {
  items: SidebarNavItem[];
  footerItems: SidebarNavItem[];
}

/** 仅当用户主动点击或键盘激活（Enter/Space 会触发原生 click）时返回 true；首次渲染与程序化跳转不触发。 */
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  const media = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return Boolean(media) || document.documentElement.classList.contains('reduced-motion');
}

interface NavIconProps {
  kind: NavIconKind;
  motion: 'idle' | 'running';
  onAnimationEnd?: (event: AnimationEvent<SVGSVGElement>) => void;
}

/** 侧栏图标：Lucide 24 viewBox 线性基准；需要分组的图标（公文包、档案夹等）以可控 SVG 分组实现。 */
export function NavIcon({ kind, motion, onAnimationEnd }: NavIconProps): ReactElement {
  const common = {
    className: 'nav-icon',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: 'false' as const,
    'data-icon': kind,
    'data-motion': motion,
    onAnimationEnd
  } as const;

  if (kind === 'dashboard') {
    return <svg {...common}>
      <rect className="nav-icon-part nav-grid-cell nav-grid-cell-1" x="3" y="3" width="7" height="9" rx="1" />
      <rect className="nav-icon-part nav-grid-cell nav-grid-cell-2" x="14" y="3" width="7" height="5" rx="1" />
      <rect className="nav-icon-part nav-grid-cell nav-grid-cell-3" x="14" y="12" width="7" height="9" rx="1" />
      <rect className="nav-icon-part nav-grid-cell nav-grid-cell-4" x="3" y="16" width="7" height="5" rx="1" data-motion-end="" />
    </svg>;
  }
  if (kind === 'briefcase') {
    return <svg {...common}>
      <g className="nav-briefcase-handle">
        <path d="M8 7.5V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v1.5" />
      </g>
      <g className="nav-briefcase-body">
        <path d="M2 11v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-7" />
      </g>
      <g className="nav-icon-part nav-briefcase-lid" data-motion-end="">
        <path d="M2 11V9.5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2V11H2Z" />
        <path d="M10 11v-1.5h4V11" />
      </g>
    </svg>;
  }
  if (kind === 'users') {
    return <svg {...common}>
      <g className="nav-icon-part nav-users-primary">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
      </g>
      <g className="nav-icon-part nav-users-secondary" data-motion-end="">
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </g>
    </svg>;
  }
  if (kind === 'file') {
    return <svg {...common}>
      <g className="nav-icon-part nav-file-paper" data-motion-end="">
        <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7l-5-5Z" />
        <path d="M10 9H8" />
        <path d="M16 13H8" />
        <path d="M16 17H8" />
      </g>
      <g className="nav-icon-part nav-file-fold">
        <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      </g>
    </svg>;
  }
  if (kind === 'folder') {
    return <svg {...common}>
      <g className="nav-icon-part nav-folder-back">
        <path d="M2 8V5a2 2 0 0 1 2-2h3.93a2 2 0 0 1 1.67.9l1.81 2.7a2 2 0 0 0 1.69.9H20a2 2 0 0 1 2 2v1" />
      </g>
      <g className="nav-icon-part nav-folder-front" data-motion-end="">
        <path d="M2 10h20v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8Z" />
        <path d="M8 14h8" />
        <path d="M8 17h5" />
      </g>
    </svg>;
  }
  if (kind === 'calendar') {
    return <svg {...common}>
      <g className="nav-calendar-frame">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4" />
        <path d="M8 2v4" />
        <path d="M3 10h18" />
      </g>
      <g className="nav-icon-part nav-calendar-days" data-motion-end="">
        <path d="M8 14h.01" />
        <path d="M12 14h.01" />
        <path d="M16 14h.01" />
        <path d="M8 18h.01" />
        <path d="M12 18h.01" />
      </g>
    </svg>;
  }
  return <svg {...common}>
    <g className="nav-icon-part nav-settings-gear" data-motion-end="">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  </svg>;
}

function NavItem({ item }: { item: SidebarNavItem }): ReactElement {
  const [motion, setMotion] = useState<{ tick: number; running: boolean }>({ tick: 0, running: false });

  const activate = () => {
    item.onActivate();
    if (prefersReducedMotion()) {
      setMotion((prev) => ({ tick: prev.tick + 1, running: false }));
      return;
    }
    // tick 变化会重挂图标，正在播放的动画会被立即中断并从第一帧重新开始，不排队。
    setMotion((prev) => ({ tick: prev.tick + 1, running: true }));
  };

  const finish = (event: AnimationEvent<SVGSVGElement>) => {
    const target = event.target as Element | null;
    if (!target || typeof target.hasAttribute !== 'function' || !target.hasAttribute('data-motion-end')) return;
    setMotion((prev) => ({ ...prev, running: false }));
  };

  return <button
    type="button"
    className={item.active ? 'nav-item active' : 'nav-item'}
    data-nav-id={item.id}
    aria-current={item.active ? 'page' : undefined}
    title={item.title}
    onClick={activate}
  >
    <NavIcon key={motion.tick} kind={item.id} motion={motion.running ? 'running' : 'idle'} onAnimationEnd={finish} />
    <span>{item.label}</span>
  </button>;
}

interface IndicatorGeometry {
  top: number;
  height: number;
}

export function SidebarNav({ items, footerItems }: SidebarNavProps): ReactElement {
  const shellRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<IndicatorGeometry>({ top: 0, height: 0 });
  const [measured, setMeasured] = useState(false);
  const [animate, setAnimate] = useState(false);
  const [stretchKey, setStretchKey] = useState(0);
  const activeId = [...items, ...footerItems].find((item) => item.active)?.id ?? '';
  const previousActiveIdRef = useRef(activeId);

  useEffect(() => {
    if (previousActiveIdRef.current === activeId) return;
    previousActiveIdRef.current = activeId;
    setStretchKey((value) => value + 1);
  }, [activeId]);

  const measure = useCallback(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const target = shell.querySelector<HTMLElement>(`.nav-item[data-nav-id="${activeId}"]`);
    if (!target || typeof target.getBoundingClientRect !== 'function') return;
    const shellRect = shell.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    if (rect.height <= 0) return;
    setIndicator({ top: rect.top - shellRect.top, height: rect.height });
    setMeasured(true);
  }, [activeId]);

  useLayoutEffect(() => {
    measure();
  }, [measure, items, footerItems]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return undefined;
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => measure());
      observer.observe(shell);
    }
    window.addEventListener('resize', measure);
    if (document.fonts?.ready) void document.fonts.ready.then(() => measure()).catch(() => undefined);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  // 首次测量完成后再启用滑动过渡，避免首屏从顶部滑到当前项。
  useEffect(() => {
    if (!measured) return undefined;
    const frame = window.requestAnimationFrame(() => setAnimate(true));
    return () => window.cancelAnimationFrame(frame);
  }, [measured]);

  const indicatorStyle = {
    '--nav-indicator-y': `${indicator.top}px`,
    '--nav-indicator-h': `${indicator.height}px`
  } as CSSProperties;

  return <aside className="sidebar" aria-label="主导航" data-glass-surface="sidebar">
    <div className="brand"><ShieldCheck size={22} aria-hidden="true" /><LiquidMetalTitle text="律师工作台" variant="brand" /></div>
    <div className="sidebar-nav-shell" ref={shellRef}>
      <span
        className="nav-indicator"
        aria-hidden="true"
        data-ready={measured ? 'true' : 'false'}
        data-animate={animate ? 'true' : 'false'}
        style={indicatorStyle}
      ><span key={stretchKey} className="nav-indicator-fill" /></span>
      <nav aria-label="主导航">{items.map((item) => <NavItem key={item.id} item={item} />)}</nav>
      <div className="sidebar-footer">{footerItems.map((item) => <NavItem key={item.id} item={item} />)}</div>
    </div>
  </aside>;
}
