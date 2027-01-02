import { type FormEvent, type PointerEvent as ReactPointerEvent, type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Copy, Trash2, X } from 'lucide-react';
import { CASE_STATUSES, type CaseListRequest, type CaseListResult, type CaseRecord, type CaseStatus } from '../../shared/cases';
import { usePageState } from '../components/page-state';
import { AsyncActionFeedback, useAsyncAction } from '../components/use-async-action';
import { DangerousActionConfirmation } from '../components/dangerous-action-confirmation';
import { CustomSelect } from '../components/custom-select';
import { LoadingAnnouncement, SkeletonList, useDelayedLoading } from '../components/skeleton';
import { StatusBadge } from './status-badge';
import { IconTooltipButton } from '../components/icon-tooltip';

interface CaseTableProps {
  selectedId?: string;
  onSelect(record: CaseRecord): void;
  onCreate(): void;
}

type ColumnKey = 'caseName' | 'caseNumber' | 'caseType' | 'status' | 'court' | 'hearingDate' | 'amount' | 'updatedAt';
const SERVER_SORT_FIELDS: Partial<Record<ColumnKey, CaseListRequest['sortBy']>> = { hearingDate: 'hearingDate', updatedAt: 'updatedAt' };
const COLUMN_LABELS: Record<ColumnKey, string> = { caseName: '案件名称', caseNumber: '案号', caseType: '类型', status: '状态', court: '法院', hearingDate: '开庭日期', amount: '涉案金额', updatedAt: '更新时间' };
const COLUMN_ORDER: ColumnKey[] = ['caseName', 'caseNumber', 'caseType', 'status', 'court', 'hearingDate', 'amount', 'updatedAt'];
const DEFAULT_WIDTHS: Record<ColumnKey, number> = { caseName: 200, caseNumber: 170, caseType: 90, status: 100, court: 200, hearingDate: 110, amount: 110, updatedAt: 140 };
const emptyRequest: CaseListRequest = { query: '', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 };

interface ColumnSort { field: ColumnKey; direction: 'asc' | 'desc'; }

export function CaseTable({ selectedId, onSelect, onCreate }: CaseTableProps): ReactElement {
  const [request, setRequest] = usePageState<CaseListRequest>('request', emptyRequest);
  const [queryDraft, setQueryDraft] = usePageState('queryDraft', '');
  const [result, setResult] = useState<CaseListResult>({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [columnSort, setColumnSort] = useState<ColumnSort>();
  const [density, setDensity] = useState<'comfortable' | 'compact'>('comfortable');
  const [widths, setWidths] = useState<Record<ColumnKey, number>>(DEFAULT_WIDTHS);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<CaseStatus>('审理中');
  const [pendingDelete, setPendingDelete] = useState<CaseRecord[]>();
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [bulkBusy, setBulkBusy] = useState(false);
  const { feedback, isWorking, showFeedback } = useAsyncAction();
  const settingsLoaded = useRef(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const anchorIdRef = useRef<string | undefined>(undefined);
  const showSkeleton = useDelayedLoading(loading);

  useEffect(() => {
    let active = true;
    void window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => {
      if (!active || settingsLoaded.current) return;
      settingsLoaded.current = true;
      setDensity(prefs.table.density);
      const stored = prefs.table.columnWidths as Partial<Record<ColumnKey, number>>;
      setWidths(current => ({ ...current, ...stored }));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (!window.lawyerWorkbench) { setLoading(false); setError('当前页面未连接桌面端。'); return; }
    setLoading(true);
    setError(undefined);
    anchorIdRef.current = undefined;
    void window.lawyerWorkbench.cases.list(request).then(next => {
      if (!active) return;
      if (request.offset && request.offset >= next.total) {
        setRequest({ ...request, offset: Math.max(0, Math.ceil(next.total / request.limit) - 1) * request.limit });
      } else { setResult(next); setSelection(new Set()); anchorIdRef.current = undefined; }
    }).catch(() => { if (active) setError('案件表格加载失败，请稍后重试。'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, setRequest]);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setRequest((current) => ({ ...current, query: queryDraft.trim(), offset: 0 })); setColumnSort(undefined); };

  const sortedItems = useMemo(() => {
    if (!columnSort) return result.items;
    const direction = columnSort.direction === 'asc' ? 1 : -1;
    return [...result.items].sort((left, right) => {
      const a = String(left[columnSort.field] ?? '');
      const b = String(right[columnSort.field] ?? '');
      const numeric = /^-?\d+(\.\d+)?$/.test(a.trim()) && /^-?\d+(\.\d+)?$/.test(b.trim());
      const dateLike = /^\d{4}-\d{2}-\d{2}/.test(a) && /^\d{4}-\d{2}-\d{2}/.test(b);
      const cmp = numeric && !dateLike ? Number(a) - Number(b) : a.localeCompare(b, 'zh-CN');
      return cmp * direction;
    });
  }, [result.items, columnSort]);

  const pageSortField = (SERVER_SORT_FIELDS as Record<string, CaseListRequest['sortBy'] | undefined>)[request.sortBy];
  const sortState = (field: ColumnKey): 'ascending' | 'descending' | undefined => {
    if (columnSort?.field === field) return columnSort.direction === 'asc' ? 'ascending' : 'descending';
    if (!columnSort && pageSortField === field) return request.sortDirection === 'asc' ? 'ascending' : 'descending';
    return undefined;
  };

  const toggleSort = (field: ColumnKey) => {
    const serverField = SERVER_SORT_FIELDS[field];
    if (serverField) {
      setColumnSort(undefined);
      setRequest((current) => ({ ...current, sortBy: serverField, sortDirection: current.sortBy === serverField && current.sortDirection === 'asc' ? 'desc' : 'asc', offset: 0 }));
      return;
    }
    setColumnSort(current => current?.field === field
      ? { field, direction: current.direction === 'asc' ? 'desc' : 'asc' }
      : { field, direction: 'asc' });
    anchorIdRef.current = undefined;
  };

  const chips = useMemo(() => {
    const rows: Array<{ label: string; clear: () => void }> = [];
    if (request.query) rows.push({ label: `搜索：${request.query}`, clear: () => { setQueryDraft(''); setRequest((current) => ({ ...current, query: '', offset: 0 })); } });
    if (request.status) rows.push({ label: `状态：${request.status}`, clear: () => setRequest((current) => ({ ...current, status: undefined, offset: 0 })) });
    if (request.caseType) rows.push({ label: `类型：${request.caseType}`, clear: () => setRequest((current) => ({ ...current, caseType: undefined, offset: 0 })) });
    if (request.scope !== 'active') rows.push({ label: request.scope === 'archived' ? '范围：已归档' : '范围：已删除', clear: () => setRequest((current) => ({ ...current, scope: 'active', offset: 0 })) });
    if (columnSort) rows.push({ label: `排序：${COLUMN_LABELS[columnSort.field]} ${columnSort.direction === 'asc' ? '↑' : '↓'}`, clear: () => setColumnSort(undefined) });
    return rows;
  }, [request, columnSort, setRequest, setQueryDraft]);

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of result.items) counts.set(item.status, (counts.get(item.status) ?? 0) + 1);
    return counts;
  }, [result.items]);
  const upcomingHearings = useMemo(() => result.items.filter(item => item.hearingDate && item.hearingDate >= todayString() && item.hearingDate <= localDate(7)).length, [result.items]);

  const persistTableSettings = useCallback((patch: Partial<{ density: 'comfortable' | 'compact'; columnWidths: Record<ColumnKey, number> }>) => {
    void window.lawyerWorkbench.uiPrefs?.update?.({ table: patch }).catch(() => undefined);
  }, []);

  const startResize = (field: ColumnKey) => (event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = widths[field];
    const move = (moveEvent: PointerEvent) => {
      const next = Math.min(900, Math.max(60, startWidth + moveEvent.clientX - startX));
      setWidths(current => ({ ...current, [field]: next }));
    };
    const up = () => {
      handle.releasePointerCapture(event.pointerId);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      setWidths(current => { persistTableSettings({ columnWidths: current }); return current; });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  };

  const toggleRow = (id: string, extendRange: boolean) => {
    const anchorId = anchorIdRef.current;
    const targetIndex = sortedItems.findIndex((item) => item.id === id);
    const anchorIndex = anchorId ? sortedItems.findIndex((item) => item.id === anchorId) : -1;
    if (extendRange && anchorIndex >= 0 && targetIndex >= 0) {
      const start = Math.min(anchorIndex, targetIndex);
      const end = Math.max(anchorIndex, targetIndex);
      const rangeIds = sortedItems.slice(start, end + 1).map((item) => item.id);
      setSelection((current) => {
        const allSelected = rangeIds.every((rangeId) => current.has(rangeId));
        const next = new Set(current);
        for (const rangeId of rangeIds) {
          if (allSelected) next.delete(rangeId);
          else next.add(rangeId);
        }
        return next;
      });
      return;
    }
    setSelection((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    anchorIdRef.current = id;
  };
  const clearSelection = () => {
    setSelection(new Set());
    anchorIdRef.current = undefined;
  };
  const toggleAll = () => {
    anchorIdRef.current = undefined;
    setSelection((current) => current.size === sortedItems.length && sortedItems.length > 0 ? new Set() : new Set(sortedItems.map((item) => item.id)));
  };
  const selectedRecords = sortedItems.filter(item => selection.has(item.id));
  const allSelected = sortedItems.length > 0 && selection.size === sortedItems.length;
  const someSelected = selection.size > 0 && !allSelected;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected, selection.size, sortedItems.length]);

  const copySelected = async () => {
    const text = selectedRecords.map(item => [item.caseNumber ?? '无案号', item.caseName, item.status, item.hearingDate ?? '—'].join(' | ')).join('\n');
    if (!text) { setCopyStatus('failed'); return; }
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus('copied');
    } catch {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(area);
        setCopyStatus(ok ? 'copied' : 'failed');
      } catch { setCopyStatus('failed'); }
    }
    window.setTimeout(() => setCopyStatus('idle'), 2500);
  };

  const bulk = async (operation: (record: CaseRecord) => Promise<unknown>, successLabel: string) => {
    const targets = selectedRecords;
    if (!targets.length || bulkBusy) return;
    setBulkBusy(true); showFeedback(undefined);
    try {
      const failed: string[] = [];
      for (const record of targets) {
        try { await operation(record); } catch { failed.push(record.caseName); }
      }
      await window.lawyerWorkbench.cases.list(request).then(setResult).catch(() => undefined);
      clearSelection();
      if (failed.length === targets.length) showFeedback({ kind: 'error', message: `${successLabel}失败 ${failed.length} 件：${failed.join('、')}。请检查后重试。` });
      else if (failed.length) showFeedback({ kind: 'warning', message: `${successLabel} ${targets.length - failed.length} 件，失败 ${failed.length} 件：${failed.join('、')}。请检查后重试失败项。` });
      else showFeedback({ kind: 'success', message: `${successLabel} ${targets.length} 件。` });
    } finally {
      setBulkBusy(false);
    }
  };

  const page = Math.floor(request.offset / request.limit) + 1;
  const pages = Math.max(1, Math.ceil(result.total / request.limit));

  return <section className="case-table-page">
    <div className="page-heading">
      <div><p className="eyebrow">案件管理</p><h1>案件表格</h1><small className="subtle">共 {result.total} 件 · 单击行进入案件详情</small></div>
      <div className="table-tools">
        <button type="button" className={density === 'compact' ? 'secondary-button active' : 'secondary-button'} aria-pressed={density === 'compact'}
          onClick={() => { const next = density === 'compact' ? 'comfortable' : 'compact'; setDensity(next); persistTableSettings({ density: next }); }}>
          {density === 'compact' ? '标准密度' : '紧凑密度'}
        </button>
        <button type="button" className="secondary-button" onClick={() => { setColumnSort({ field: 'hearingDate', direction: 'asc' }); }}>按开庭日期排序</button>
        <button type="button" className="primary-button" onClick={onCreate}>新建案件</button>
      </div>
    </div>
    <div className="list-toolbar">
      <form className="case-search" onSubmit={submitSearch}><input value={queryDraft} onChange={(event) => setQueryDraft(event.target.value)} placeholder="搜索案件名称、案号或法院" aria-label="搜索案件表格" /><button type="submit">搜索</button></form>
      <CustomSelect value={request.status ?? ''} aria-label="案件状态筛选" options={[{ value: '', label: '全部状态' }, ...CASE_STATUSES]} onChange={(status) => { setRequest((current) => ({ ...current, status: (status || undefined) as CaseStatus | undefined, offset: 0 })); setColumnSort(undefined); }} />
      <CustomSelect value={request.caseType ?? ''} aria-label="案件类型筛选" options={[{ value: '', label: '全部类型' }, ...['民事', '刑事', '行政', '执行', '非诉', '合同', '婚姻家庭', '劳动', '交通', '公司', '其他'].map((type) => ({ value: type, label: type }))]} onChange={(caseType) => setRequest((current) => ({ ...current, caseType: caseType || undefined, offset: 0 }))} />
      <CustomSelect value={request.scope} aria-label="案件范围" options={[{ value: 'active', label: '当前案件' }, { value: 'archived', label: '已归档' }, { value: 'deleted', label: '已删除' }, { value: 'all', label: '全部范围' }]} onChange={(scope) => setRequest((current) => ({ ...current, scope: scope as CaseListRequest['scope'], offset: 0 }))} />
      <button type="button" className="text-button" onClick={() => { setQueryDraft(''); setRequest({ ...emptyRequest, limit: request.limit }); setColumnSort(undefined); }}>清空筛选</button>
    </div>
    {chips.length > 0 && <div className="filter-chips" aria-label="已应用筛选">
      {chips.map(chip => <button type="button" key={chip.label} className="filter-chip" onClick={chip.clear} aria-label={'移除筛选：' + chip.label}>{chip.label}<X size={12} aria-hidden="true" /></button>)}
    </div>}
    <div className="metric-row" aria-label="指标联动">
      <span>当前范围 <strong>{result.total}</strong> 件</span>
      <span>本页 7 天内开庭 <strong>{upcomingHearings}</strong> 件</span>
      {[...statusCounts.entries()].map(([status, count]) => <button type="button" key={status} className={request.status === status ? 'metric-chip active' : 'metric-chip'}
        aria-pressed={request.status === status} onClick={() => setRequest((current) => ({ ...current, status: current.status === status ? undefined : status as CaseStatus, offset: 0 }))}>
        本页 {status} <strong>{count}</strong>
      </button>)}
    </div>
    <AsyncActionFeedback feedback={feedback} isWorking={isWorking} />
    {selection.size > 0 && <div className="bulk-bar" role="toolbar" aria-label="批量操作" aria-busy={bulkBusy || undefined}>
      <strong>已选 {selection.size} 件</strong>
      <span className="bulk-busy" role="status">{bulkBusy ? <><span className="spinner" aria-hidden="true" />处理中…</> : ''}</span>
      <button type="button" className="secondary-button" onClick={() => void copySelected()}><Copy size={15} /> 快捷复制{copyStatus === 'copied' ? '（已复制）' : copyStatus === 'failed' ? '（复制失败）' : ''}</button>
      <button type="button" className="secondary-button" disabled={bulkBusy} onClick={() => void bulk(record => window.lawyerWorkbench.cases.archive(record.id), '已归档')}><Archive size={15} /> 归档</button>
      <button type="button" className="secondary-button" disabled={bulkBusy} onClick={() => void bulk(record => window.lawyerWorkbench.cases.unarchive(record.id), '已取消归档')}><ArchiveRestore size={15} /> 取消归档</button>
      <label className="inline-select">批量状态
        <CustomSelect aria-label="批量状态" value={bulkStatus} options={CASE_STATUSES} onChange={(status) => setBulkStatus(status as CaseStatus)} />
      </label>
      <button type="button" className="secondary-button" disabled={bulkBusy} onClick={() => void bulk(record => window.lawyerWorkbench.cases.setStatus(record.id, bulkStatus), '已更新状态')}>应用状态</button>
      <button type="button" className="danger-button" disabled={bulkBusy} onClick={() => setPendingDelete(selectedRecords)}><Trash2 size={15} /> 删除</button>
      <button type="button" className="text-button" onClick={clearSelection}>取消选择</button>
    </div>}
    {error ? <p className="form-error">{error}</p> : loading ? <>
      <LoadingAnnouncement message="正在加载案件表格" />
      {showSkeleton && <div className="case-table-wrap case-table-skeleton"><SkeletonList rows={6} variant="table" /></div>}
    </> : sortedItems.length === 0 ? <p className="subtle-empty">没有符合条件的案件。</p> : <>
      <div className="case-table-wrap"><table className="case-table" data-density={density} style={{ minWidth: COLUMN_ORDER.reduce((sum, field) => sum + widths[field], 0) }}>
        <thead><tr>
          <th className="select-column" style={{ width: 40 }}><input ref={selectAllRef} type="checkbox" aria-label="选择本页全部案件" checked={allSelected} onChange={toggleAll} /></th>
          {COLUMN_ORDER.map((field) => <th key={field} style={{ width: widths[field] }} aria-sort={sortState(field) ?? undefined}>
            <span className="th-label"><button type="button" className="th-sort" onClick={() => toggleSort(field)}>{COLUMN_LABELS[field]}</button></span>
            <span className="column-resize-handle" role="separator" aria-orientation="vertical" aria-label={'调整' + COLUMN_LABELS[field] + '列宽'} onPointerDown={startResize(field)} />
          </th>)}
        </tr></thead>
        <tbody>{sortedItems.map((record) => <tr key={record.id} className={record.id === selectedId ? 'selected-row' : undefined} onClick={() => onSelect(record)}>
          <td onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={'选择案件：' + record.caseName} checked={selection.has(record.id)} onClick={(event) => { event.stopPropagation(); toggleRow(record.id, event.shiftKey); }} onChange={() => undefined} /></td>
          <td title={record.caseName}><strong>{record.caseName}</strong></td>
          <td title={record.caseNumber ?? undefined}>{record.caseNumber ?? '—'}</td>
          <td>{record.caseType}</td>
          <td><StatusBadge status={record.status} /></td>
          <td title={record.court ?? undefined}>{record.court ?? '—'}</td>
          <td>{record.hearingDate ?? '—'}</td>
          <td>{record.amount ? `¥ ${record.amount}` : '—'}</td>
          <td>{formatDateTime(record.updatedAt)}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="pagination"><span>共 {result.total} 项，第 {page}/{pages} 页</span><div>
        <IconTooltipButton className="icon-button" label="上一页" disabled={page <= 1} onClick={() => setRequest((current) => ({ ...current, offset: Math.max(0, current.offset - current.limit) }))}>‹</IconTooltipButton>
        <IconTooltipButton className="icon-button" label="下一页" disabled={page >= pages} onClick={() => setRequest((current) => ({ ...current, offset: current.offset + current.limit }))}>›</IconTooltipButton>
      </div></div>
    </>}
    <DangerousActionConfirmation open={Boolean(pendingDelete?.length)} title="删除案件" objectName={pendingDelete?.length === 1 ? pendingDelete[0].caseName : `${pendingDelete?.length ?? 0} 件案件`}
      impact="所选案件将移入已删除列表，相关文书与证据随案件保留，可之后恢复。" recoverability="recoverable"
      recoveryText="已删除案件可在「案件」表格的已删除范围中恢复。" confirmLabel="删除案件"
      onCancel={() => setPendingDelete(undefined)}
      onConfirm={async () => {
        const targets = pendingDelete!;
        const failed: string[] = [];
        for (const record of targets) {
          try { await window.lawyerWorkbench.cases.remove(record.id); } catch { failed.push(record.caseName); }
        }
        await window.lawyerWorkbench.cases.list(request).then(setResult).catch(() => undefined);
        clearSelection();
        if (failed.length === targets.length) throw new Error(`删除失败 ${failed.length} 件：${failed.join('、')}。`);
        showFeedback(failed.length
          ? { kind: 'warning', message: `已删除 ${targets.length - failed.length} 件，失败 ${failed.length} 件：${failed.join('、')}。` }
          : { kind: 'success', message: `已删除 ${targets.length} 件案件。` });
      }}
      onCompleted={() => setPendingDelete(undefined)} />
  </section>;
}

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function localDate(offset: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
}

function formatDateTime(value: string): string { return value.replace('T', ' ').slice(0, 16); }