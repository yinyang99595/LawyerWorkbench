import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Pin, PinOff, Plus, RotateCcw, X } from 'lucide-react';
import type { CaseRecord } from '../../shared/cases';
import type { CaseDetailTab } from './case-detail';
import { CaseRail } from './case-rail';
import { CaseTable } from './case-table';
import { CaseDetail } from './case-detail';
import { useSimpleMenu } from '../components/use-simple-menu';
import { IconTooltipButton } from '../components/icon-tooltip';

const MIN_RAIL_WIDTH = 220;
const MAX_RAIL_WIDTH = 560;
/** 分隔线的可见宽度与命中区域宽度（命中区 >= 10px，便于鼠标靠近即可拖动）。 */
const RESIZER_WIDTH = 10;

interface CaseWorkspaceProps {
  selected?: CaseRecord;
  detailTab: CaseDetailTab;
  targetId?: string;
  backLabel?: string;
  refreshSignal?: number;
  onSelect(record: CaseRecord): void;
  onCreate(): void;
  onBack(): void;
  onEdit(record: CaseRecord): void;
  onChanged(): void;
  /** 关闭当前选中的案件标签时调用：返回 false 表示暂时无法读取下一个案件，标签应保留。 */
  onCloseTab?(id: string, remaining?: string[]): void | boolean | Promise<void | boolean>;
}

interface CaseTabState {
  pinned: string[];
  open: string[];
  recentlyClosed: string[];
}

export function CaseWorkspace({ selected, detailTab, targetId, backLabel, refreshSignal, onSelect, onCreate, onBack, onEdit, onChanged, onCloseTab }: CaseWorkspaceProps): ReactElement {
  const [railWidth, setRailWidth] = useState(264);
  const [dragging, setDragging] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  const [tabs, setTabs] = useState<CaseTabState>({ pinned: [], open: [], recentlyClosed: [] });
  const [tabsLoaded, setTabsLoaded] = useState(false);
  const [tabNames, setTabNames] = useState<Record<string, string>>({});
  const recentlyMenu = useSimpleMenu<HTMLSpanElement, HTMLSpanElement>();
  const {
    open: recentlyClosedOpen,
    close: closeRecentlyMenu,
    toggle: toggleRecentlyMenu,
    activeIndex: recentlyActiveIndex,
    setActiveIndex: setRecentlyActiveIndex,
    rootRef: recentlyRootRef,
    triggerRef: recentlyTriggerRef,
    menuRef: recentlyMenuRef,
    onRootKeyDown: onRecentlyMenuKeyDown,
    onRootBlur: onRecentlyMenuBlur
  } = recentlyMenu;
  const [tabAlert, setTabAlert] = useState<string>();
  const [viewMode, setViewMode] = useState<'list' | 'table'>('list');
  const draggingRef = useRef(false);
  const dragWidth = useRef<number | null>(null);
  const railWidthRef = useRef(railWidth);
  railWidthRef.current = railWidth;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // 窄窗(外窗 1024 → innerWidth ≈ 1011)下按视口比例收敛 rail,详情区始终保留可用宽度。
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    let active = true;
    void window.lawyerWorkbench.uiPrefs?.get?.().then(loaded => {
      if (!active) return;
      setRailWidth(Math.min(MAX_RAIL_WIDTH, Math.max(MIN_RAIL_WIDTH, loaded.workspace.railWidth)));
      setTabs(() => {
        const merged = { ...loaded.caseTabs };
        const currentSelected = selectedRef.current;
        if (currentSelected && !currentSelected.deletedAt
          && !merged.open.includes(currentSelected.id) && !merged.pinned.includes(currentSelected.id)) {
          merged.open = [...merged.open, currentSelected.id].slice(-20);
          void window.lawyerWorkbench.uiPrefs?.update?.({ caseTabs: merged }).catch(() => undefined);
        }
        return merged;
      });
      setTabsLoaded(true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const ids = [...new Set([...tabs.pinned, ...tabs.open, ...tabs.recentlyClosed])];
    const missing = ids.filter(id => !(id in tabNames));
    if (!missing.length) return;
    let active = true;
    void Promise.all(missing.map(async id => {
      try {
        const record = await window.lawyerWorkbench.cases.get(id);
        return [id, record?.caseName ?? '已删除的案件'] as const;
      } catch { return [id, '加载失败'] as const; }
    })).then(entries => { if (active) setTabNames(current => ({ ...current, ...Object.fromEntries(entries) })); });
    return () => { active = false; };
  }, [tabs.pinned, tabs.open, tabs.recentlyClosed, tabNames]);

  useEffect(() => {
    // 等偏好读取完成后再把当前案件并入标签，避免挂载初期用空状态覆盖已保存的固定/最近关闭。
    if (!tabsLoaded || !selected || selected.deletedAt) return;
    setTabs(current => {
      if (current.open.includes(selected.id) || current.pinned.includes(selected.id)) return current;
      const next = { ...current, open: [...current.open, selected.id].slice(-20) };
      void window.lawyerWorkbench.uiPrefs?.update?.({ caseTabs: next }).catch(() => undefined);
      return next;
    });
  }, [selected, tabsLoaded]);

  const persistTabs = useCallback((next: CaseTabState) => {
    setTabs(next);
    void window.lawyerWorkbench.uiPrefs?.update?.({ caseTabs: next }).catch(() => undefined);
  }, []);

  const togglePin = (id: string) => {
    if (tabs.pinned.includes(id)) persistTabs({ ...tabs, pinned: tabs.pinned.filter(item => item !== id) });
    else persistTabs({ ...tabs, pinned: [...tabs.pinned, id] });
  };

  const openTab = async (id: string) => {
    setTabAlert(undefined);
    try {
      const record = await window.lawyerWorkbench.cases.get(id);
      if (!record || record.deletedAt) { setTabAlert('该案件已删除，无法打开。'); return; }
      onSelect(record);
    } catch { setTabAlert('暂时无法读取该案件，请重试。'); }
  };

  const closeTab = async (id: string) => {
    setTabAlert(undefined);
    const next: CaseTabState = {
      pinned: tabs.pinned.filter(item => item !== id),
      open: tabs.open.filter(item => item !== id),
      recentlyClosed: [id, ...tabs.recentlyClosed.filter(item => item !== id)].slice(0, 10)
    };
    if (selected?.id === id && onCloseTab) {
      const remaining = [...next.pinned, ...next.open.filter(item => !next.pinned.includes(item))];
      try {
        const result = await onCloseTab(id, remaining);
        if (result === false) { setTabAlert('暂时无法读取下一个案件，已保留当前标签，请稍后重试关闭。'); return; }
      } catch {
        setTabAlert('暂时无法读取下一个案件，已保留当前标签，请稍后重试关闭。');
        return;
      }
    }
    persistTabs(next);
    closeRecentlyMenu(false);
  };

  // 先确认案件可读，再把标签从未关闭列表移回打开列表；读取失败时保留入口并允许原地重试。
  const reopenTab = async (id: string) => {
    setTabAlert(undefined);
    try {
      const record = await window.lawyerWorkbench.cases.get(id);
      if (!record || record.deletedAt) { setTabAlert('该案件已删除，无法重新打开。'); return; }
      persistTabs({ ...tabs, open: [...tabs.open, id].slice(-20), recentlyClosed: tabs.recentlyClosed.filter(item => item !== id) });
      closeRecentlyMenu(true);
      onSelect(record);
    } catch {
      setTabAlert('暂时无法读取该案件，请重试。');
    }
  };

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== undefined && event.button !== 0) return;
    draggingRef.current = true;
    dragWidth.current = railWidthRef.current;
    setDragging(true);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 旧版环境无指针捕获时仍可拖动 */ }
    event.preventDefault();
  };
  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const rail = event.currentTarget.parentElement;
    if (!rail) return;
    const bounds = rail.getBoundingClientRect();
    const next = Math.min(maxRailWidth, Math.max(MIN_RAIL_WIDTH, event.clientX - bounds.left));
    dragWidth.current = next;
    setRailWidth(next);
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
    const width = Math.round(Math.min(maxRailWidth, Math.max(MIN_RAIL_WIDTH, dragWidth.current ?? railWidthRef.current)));
    dragWidth.current = null;
    setRailWidth(width);
    void window.lawyerWorkbench.uiPrefs?.update?.({ workspace: { railWidth: width } }).catch(() => undefined);
  };
  const resizeByKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const width = Math.min(maxRailWidth, Math.max(MIN_RAIL_WIDTH, Math.round(railWidthRef.current) + (event.key === 'ArrowRight' ? 16 : -16)));
    setRailWidth(width);
    void window.lawyerWorkbench.uiPrefs?.update?.({ workspace: { railWidth: width } }).catch(() => undefined);
  };

  const orderedTabs = [...tabs.pinned, ...tabs.open.filter(id => !tabs.pinned.includes(id))];
  // 预留侧栏、分隔线与详情区最小可用宽度：窄窗或 125% 缩放下自动收敛左侧案件列表，避免详情被挤到不可用。
  const maxRailWidth = Math.max(MIN_RAIL_WIDTH, Math.min(MAX_RAIL_WIDTH, viewportWidth - 740));
  const effectiveRailWidth = Math.round(Math.min(railWidth, maxRailWidth));
  const splitPercent = Math.round((effectiveRailWidth / Math.max(1, viewportWidth)) * 10000) / 100;
  const bodyStyle = { gridTemplateColumns: `${effectiveRailWidth}px ${RESIZER_WIDTH}px minmax(0, 1fr)`, '--rail-width': `${effectiveRailWidth}px`, '--rail-split': `${splitPercent}%` } as CSSProperties;
  const recentActive = tabs.recentlyClosed.length ? Math.min(recentlyActiveIndex, tabs.recentlyClosed.length - 1) : 0;

  return <section className="case-workspace">
    <div className="workspace-tabs" role="tablist" aria-label="打开的案件">
      {orderedTabs.map(id => <span key={id} className={selected?.id === id ? 'case-tab active' : 'case-tab'} role="presentation">
        <button type="button" role="tab" aria-selected={selected?.id === id} className="case-tab-label" title={tabNames[id] ?? ''} onClick={() => void openTab(id)}>
          {tabs.pinned.includes(id) && <Pin size={12} aria-hidden="true" />}{tabNames[id] ?? '案件'}
        </button>
        <IconTooltipButton className="case-tab-pin" label={(tabs.pinned.includes(id) ? '取消固定：' : '固定标签：') + (tabNames[id] ?? '')} tooltip={tabs.pinned.includes(id) ? '取消固定' : '固定标签'} onClick={() => togglePin(id)}>
          {tabs.pinned.includes(id) ? <PinOff size={12} /> : <Pin size={12} />}
        </IconTooltipButton>
        <IconTooltipButton className="case-tab-close" label={'关闭标签：' + (tabNames[id] ?? '')} tooltip="关闭标签" onClick={() => void closeTab(id)}><X size={12} /></IconTooltipButton>
      </span>)}
      {tabs.recentlyClosed.length > 0 && <span ref={recentlyRootRef} className="recently-closed-wrap" onKeyDown={onRecentlyMenuKeyDown} onBlur={onRecentlyMenuBlur}>
        <button ref={recentlyTriggerRef} type="button" className="text-button" aria-expanded={recentlyClosedOpen} aria-controls="recently-closed-menu" onClick={() => { toggleRecentlyMenu(); setTabAlert(undefined); }}><RotateCcw size={13} aria-hidden="true" /> 最近关闭</button>
        {recentlyClosedOpen && <span id="recently-closed-menu" ref={recentlyMenuRef} className="recently-closed-menu" role="menu">
          {tabs.recentlyClosed.map((id, index) => <button
            type="button"
            role="menuitem"
            key={id}
            tabIndex={index === recentActive ? 0 : -1}
            onFocus={() => setRecentlyActiveIndex(index)}
            onMouseEnter={() => setRecentlyActiveIndex(index)}
            onClick={() => void reopenTab(id)}
          >{tabNames[id] ?? '案件'}</button>)}
        </span>}
      </span>}
      <span className="workspace-mode-switch" role="group" aria-label="案件视图模式">
        <button type="button" className={viewMode === 'list' ? 'mode-button active' : 'mode-button'} aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}>列表视图</button>
        <button type="button" className={viewMode === 'table' ? 'mode-button active' : 'mode-button'} aria-pressed={viewMode === 'table'} onClick={() => setViewMode('table')}>表格视图</button>
      </span>
    </div>
    {tabAlert && <p className="tab-alert" role="alert">{tabAlert}</p>}
    {viewMode === 'table' ? <div className="workspace-table-mode">
      <CaseTable selectedId={selected?.id} onCreate={onCreate} onSelect={(record) => { setViewMode('list'); onSelect(record); }} />
    </div> : <div className={dragging ? 'workspace-body resizing' : 'workspace-body'} style={bodyStyle}>
      <CaseRail key={refreshSignal ?? 0} selectedId={selected?.id} onSelect={onSelect} onCreate={onCreate} />
      <div className="workspace-resizer" role="separator" aria-orientation="vertical" aria-label="调整案件列表宽度" aria-valuemin={MIN_RAIL_WIDTH} aria-valuemax={maxRailWidth} aria-valuenow={effectiveRailWidth} tabIndex={0} title="拖动调整左侧案件列表宽度（也可用 ← → 微调）"
        onPointerDown={startDrag} onPointerMove={drag} onPointerUp={endDrag} onPointerCancel={endDrag} onKeyDown={resizeByKey}><span className="workspace-resizer-grip" aria-hidden="true" /></div>
      <div className="workspace-detail">
        {selected ? <CaseDetail key={selected.id} id={selected.id} initialTab={detailTab} targetId={targetId} backLabel={backLabel} onBack={onBack} onEdit={onEdit} onChanged={onChanged} />
          : <div className="empty-state workspace-empty"><h2>选择案件开始工作</h2><p>从左侧列表选择案件,或使用键盘上下方向键切换。也可以新建案件。</p><button type="button" className="secondary-button" onClick={onCreate}><Plus size={16} /> 新建案件</button></div>}
      </div>
    </div>}
  </section>;
}