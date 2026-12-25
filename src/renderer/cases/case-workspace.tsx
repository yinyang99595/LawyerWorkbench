import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Pin, PinOff, Plus, RotateCcw, X } from 'lucide-react';
import type { CaseRecord } from '../../shared/cases';
import type { CaseDetailTab } from './case-detail';
import { CaseRail } from './case-rail';
import { CaseTable } from './case-table';
import { CaseDetail } from './case-detail';

const MIN_RAIL_WIDTH = 220;
const MAX_RAIL_WIDTH = 560;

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
  onCloseTab?(id: string): void;
}

interface CaseTabState {
  pinned: string[];
  open: string[];
  recentlyClosed: string[];
}

export function CaseWorkspace({ selected, detailTab, targetId, backLabel, refreshSignal, onSelect, onCreate, onBack, onEdit, onChanged, onCloseTab }: CaseWorkspaceProps): ReactElement {
  const [railWidth, setRailWidth] = useState(264);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  const [tabs, setTabs] = useState<CaseTabState>({ pinned: [], open: [], recentlyClosed: [] });
  const [tabNames, setTabNames] = useState<Record<string, string>>({});
  const [recentlyClosedOpen, setRecentlyClosedOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'table'>('list');
  const dragging = useRef(false);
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
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const ids = [...new Set([...tabs.pinned, ...tabs.open])];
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
  }, [tabs.pinned, tabs.open, tabNames]);

  useEffect(() => {
    if (!selected || selected.deletedAt) return;
    setTabs(current => {
      if (current.open.includes(selected.id) || current.pinned.includes(selected.id)) return current;
      const next = { ...current, open: [...current.open, selected.id].slice(-20) };
      void window.lawyerWorkbench.uiPrefs?.update?.({ caseTabs: next }).catch(() => undefined);
      return next;
    });
  }, [selected]);

  const persistTabs = useCallback((next: CaseTabState) => {
    setTabs(next);
    void window.lawyerWorkbench.uiPrefs?.update?.({ caseTabs: next }).catch(() => undefined);
  }, []);

  const togglePin = (id: string) => {
    if (tabs.pinned.includes(id)) persistTabs({ ...tabs, pinned: tabs.pinned.filter(item => item !== id) });
    else persistTabs({ ...tabs, pinned: [...tabs.pinned, id] });
  };

  const closeTab = (id: string) => {
    const next: CaseTabState = {
      pinned: tabs.pinned.filter(item => item !== id),
      open: tabs.open.filter(item => item !== id),
      recentlyClosed: [id, ...tabs.recentlyClosed.filter(item => item !== id)].slice(0, 10)
    };
    persistTabs(next);
    setRecentlyClosedOpen(false);
    if (selected?.id === id) onCloseTab?.(id);
  };

  const reopenTab = (id: string) => {
    persistTabs({ ...tabs, open: [...tabs.open, id].slice(-20), recentlyClosed: tabs.recentlyClosed.filter(item => item !== id) });
    setRecentlyClosedOpen(false);
    void window.lawyerWorkbench.cases.get(id).then(record => { if (record && !record.deletedAt) onSelect(record); }).catch(() => undefined);
  };

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const rail = event.currentTarget.parentElement;
    if (!rail) return;
    const bounds = rail.getBoundingClientRect();
    setRailWidth(Math.min(maxRailWidth, Math.max(MIN_RAIL_WIDTH, event.clientX - bounds.left)));
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    event.currentTarget.releasePointerCapture(event.pointerId);
    const width = Math.round(railWidth);
    setRailWidth(width);
    void window.lawyerWorkbench.uiPrefs?.update?.({ workspace: { railWidth: width } }).catch(() => undefined);
  };
  const resizeByKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const width = Math.min(maxRailWidth, Math.max(MIN_RAIL_WIDTH, railWidth + (event.key === 'ArrowRight' ? 16 : -16)));
    setRailWidth(width);
    void window.lawyerWorkbench.uiPrefs?.update?.({ workspace: { railWidth: width } }).catch(() => undefined);
  };

  const orderedTabs = [...tabs.pinned, ...tabs.open.filter(id => !tabs.pinned.includes(id))];
  // 预留详情区宽度(侧栏 + 内容留白 + 详情最小可用宽度),保证窄窗下详情仍有空间。
  const maxRailWidth = Math.max(MIN_RAIL_WIDTH, Math.min(MAX_RAIL_WIDTH, viewportWidth - 600));
  const effectiveRailWidth = Math.min(railWidth, maxRailWidth);

  return <section className="case-workspace">
    <div className="workspace-tabs" role="tablist" aria-label="打开的案件">
      {orderedTabs.map(id => <span key={id} className={selected?.id === id ? 'case-tab active' : 'case-tab'} role="presentation">
        <button type="button" role="tab" aria-selected={selected?.id === id} className="case-tab-label" title={tabNames[id] ?? ''} onClick={() => { void window.lawyerWorkbench.cases.get(id).then(record => { if (record && !record.deletedAt) onSelect(record); }).catch(() => undefined); }}>
          {tabs.pinned.includes(id) && <Pin size={12} aria-hidden="true" />}{tabNames[id] ?? '案件'}
        </button>
        <button type="button" className="case-tab-pin" title={tabs.pinned.includes(id) ? '取消固定' : '固定标签'} aria-label={(tabs.pinned.includes(id) ? '取消固定：' : '固定标签：') + (tabNames[id] ?? '')} onClick={() => togglePin(id)}>
          {tabs.pinned.includes(id) ? <PinOff size={12} /> : <Pin size={12} />}
        </button>
        <button type="button" className="case-tab-close" title="关闭标签" aria-label={'关闭标签：' + (tabNames[id] ?? '')} onClick={() => closeTab(id)}><X size={12} /></button>
      </span>)}
      {tabs.recentlyClosed.length > 0 && <span className="recently-closed-wrap">
        <button type="button" className="text-button" aria-expanded={recentlyClosedOpen} onClick={() => setRecentlyClosedOpen(value => !value)}><RotateCcw size={13} aria-hidden="true" /> 最近关闭</button>
        {recentlyClosedOpen && <span className="recently-closed-menu" role="menu">
          {tabs.recentlyClosed.map(id => <button type="button" role="menuitem" key={id} onClick={() => reopenTab(id)}>{tabNames[id] ?? '案件'}</button>)}
        </span>}
      </span>}
      <span className="workspace-mode-switch" role="group" aria-label="案件视图模式">
        <button type="button" className={viewMode === 'list' ? 'mode-button active' : 'mode-button'} aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}>列表视图</button>
        <button type="button" className={viewMode === 'table' ? 'mode-button active' : 'mode-button'} aria-pressed={viewMode === 'table'} onClick={() => setViewMode('table')}>表格视图</button>
      </span>
    </div>
    {viewMode === 'table' ? <div className="workspace-table-mode">
      <CaseTable selectedId={selected?.id} onCreate={onCreate} onSelect={(record) => { setViewMode('list'); onSelect(record); }} />
    </div> : <div className="workspace-body" style={{ gridTemplateColumns: `${effectiveRailWidth}px 6px minmax(0, 1fr)` }}>
      <CaseRail key={refreshSignal ?? 0} selectedId={selected?.id} onSelect={onSelect} onCreate={onCreate} />
      <div className="workspace-resizer" role="separator" aria-orientation="vertical" aria-label="调整案件列表宽度" tabIndex={0}
        onPointerDown={startDrag} onPointerMove={drag} onPointerUp={endDrag} onPointerCancel={endDrag} onKeyDown={resizeByKey} />
      <div className="workspace-detail">
        {selected ? <CaseDetail key={selected.id} id={selected.id} initialTab={detailTab} targetId={targetId} backLabel={backLabel} onBack={onBack} onEdit={onEdit} onChanged={onChanged} />
          : <div className="empty-state workspace-empty"><h2>选择案件开始工作</h2><p>从左侧列表选择案件,或使用键盘上下方向键切换。也可以新建案件。</p><button type="button" className="secondary-button" onClick={onCreate}><Plus size={16} /> 新建案件</button></div>}
      </div>
    </div>}
  </section>;
}