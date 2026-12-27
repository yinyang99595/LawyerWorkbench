import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react';
import { CASE_STATUSES, CASE_TYPES, type CaseListRequest, type CaseListResult, type CaseRecord, type CaseStatus } from '../../shared/cases';
import { toActionableMessage } from '../../shared/errors';
import { usePageState } from '../components/page-state';
import { LoadingAnnouncement, SkeletonList, useDelayedLoading } from '../components/skeleton';
import { CustomSelect } from '../components/custom-select';
import { StatusBadge } from './status-badge';

interface CaseRailProps {
  selectedId?: string;
  onSelect(record: CaseRecord): void;
  onCreate(): void;
}

const emptyRequest: CaseListRequest = { query: '', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 };
const SCOPES: Array<{ scope: CaseListRequest['scope']; label: string }> = [
  { scope: 'active', label: '当前案件' },
  { scope: 'archived', label: '已归档' },
  { scope: 'deleted', label: '已删除' }
];

function buildRequest(overrides: Partial<CaseListRequest>): CaseListRequest {
  return { ...emptyRequest, ...overrides };
}

function localToday(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** 开庭日期越近,徽标越警示;已过期按最高级提示。 */
function dueTone(hearingDate: string | null, today: string): 'none' | 'soon' | 'today' | 'late' {
  if (!hearingDate) return 'none';
  if (hearingDate === today) return 'today';
  const diff = Math.round((Date.parse(hearingDate + 'T00:00:00') - Date.parse(today + 'T00:00:00')) / 86400000);
  if (diff < 0) return 'late';
  if (diff <= 14) return 'soon';
  return 'none';
}

export function CaseRail({ selectedId, onSelect, onCreate }: CaseRailProps): ReactElement {
  const [request, setRequest] = usePageState<CaseListRequest>('request', emptyRequest);
  const [queryDraft, setQueryDraft] = usePageState('queryDraft', '');
  const [result, setResult] = useState<CaseListResult>({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [scopeCounts, setScopeCounts] = useState<Record<string, number>>({});
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const showSkeleton = useDelayedLoading(loading);
  const today = localToday();

  useEffect(() => {
    let active = true;
    if (!window.lawyerWorkbench) { setLoading(false); setError('当前页面未连接桌面端。'); return undefined; }
    setLoading(true);
    setError(undefined);
    void window.lawyerWorkbench.cases.list(request).then(next => {
      if (!active) return;
      if (request.offset && request.offset >= next.total) {
        setRequest({ ...request, offset: Math.max(0, Math.ceil(next.total / request.limit) - 1) * request.limit });
      } else setResult(next);
    }).catch((reason) => { if (active) setError(toActionableMessage(reason, '案件列表加载失败,请稍后重试。')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, setRequest]);

  // 范围与状态的计数来自主进程一次聚合查询,只统计数量不取回明细。
  useEffect(() => {
    let active = true;
    const api = window.lawyerWorkbench;
    if (!api?.cases.count) return undefined;
    void api.cases.count(buildRequest({ query: request.query, caseType: request.caseType, scope: request.scope })).then((counts) => {
      if (!active) return;
      setScopeCounts(counts.scope);
      setStatusCounts(counts.status);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [request.query, request.caseType, request.scope]);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setRequest((current) => ({ ...current, query: queryDraft.trim(), offset: 0 })); };
  const page = Math.floor(request.offset / request.limit) + 1;
  const pages = Math.max(1, Math.ceil(result.total / request.limit));
  const activeStatusCount = CASE_STATUSES.reduce((sum, status) => sum + (statusCounts[status] ?? 0), 0);

  const moveSelection = (direction: -1 | 1) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-rail-row]') ?? []);
    if (!rows.length) return;
    const current = rows.findIndex(row => row.dataset.caseId === selectedId);
    const next = current < 0 ? (direction === 1 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, current + direction));
    const row = rows[next];
    row?.focus();
    const record = result.items.find(item => item.id === row?.dataset.caseId);
    if (record) onSelect(record);
  };

  const railKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveSelection(event.key === 'ArrowDown' ? 1 : -1);
    }
  };

  return <aside className="case-rail" aria-label="案件列表">
    <div className="rail-heading">
      <h2>案件</h2>
      <button type="button" className="primary-button rail-create" onClick={onCreate}><Plus size={15} aria-hidden="true" /> 新建案件</button>
    </div>
    <form className="case-search rail-search" onSubmit={submitSearch}>
      <Search size={15} aria-hidden="true" />
      <input value={queryDraft} onChange={(event) => setQueryDraft(event.target.value)} placeholder="搜索名称 / 案号 / 法院" aria-label="搜索案件" />
      <button type="submit">搜索</button>
    </form>
    <div className="rail-pills" role="group" aria-label="案件范围">
      {SCOPES.map((entry) => <button type="button" key={entry.scope}
        className={request.scope === entry.scope ? 'rail-pill active' : 'rail-pill'}
        aria-pressed={request.scope === entry.scope}
        onClick={() => setRequest((current) => ({ ...current, scope: entry.scope, offset: 0 }))}>
        {entry.label}<b>{scopeCounts[entry.scope] ?? 0}</b>
      </button>)}
    </div>
    <div className="rail-type-row">
      <CustomSelect
        className="rail-select-status"
        size="xs"
        value={request.status ?? ''}
        aria-label="案件状态筛选"
        options={[
          { value: '', label: `全部状态 (${activeStatusCount})` },
          ...CASE_STATUSES.map((status) => ({ value: status, label: `${status} (${statusCounts[status] ?? 0})` }))
        ]}
        onChange={(status) => setRequest((current) => ({ ...current, status: (status || undefined) as CaseStatus | undefined, offset: 0 }))}
      />
      <CustomSelect
        size="xs"
        value={request.caseType ?? ''}
        aria-label="案件类型筛选"
        options={[{ value: '', label: '全部类型' }, ...CASE_TYPES]}
        onChange={(caseType) => setRequest((current) => ({ ...current, caseType: caseType || undefined, offset: 0 }))}
      />
      <button type="button" className="text-button" onClick={() => { setQueryDraft(''); setRequest({ scope: request.scope, query: '', sortBy: 'updatedAt', sortDirection: 'desc', offset: 0, limit: request.limit }); }}>清空筛选</button>
    </div>
    <div className="rail-list" ref={listRef} tabIndex={0} onKeyDown={railKeyDown} role="listbox" aria-label="案件切换列表">
      {error ? <p className="form-error" role="alert">{error}</p> : showSkeleton ? <><LoadingAnnouncement message="正在加载案件" /><SkeletonList rows={6} variant="rail" /></> : loading ? <LoadingAnnouncement message="正在加载案件" /> : result.items.length === 0 ? <p className="subtle-empty">没有符合条件的案件。</p> :
        result.items.map((record) => {
          const tone = dueTone(record.hearingDate, today);
          return <button type="button" role="option" aria-selected={record.id === selectedId} data-rail-row data-case-id={record.id}
            key={record.id} className={record.id === selectedId ? 'rail-card selected' : 'rail-card'} onClick={() => onSelect(record)}>
            <span className="rail-card-top">
              <span className="rail-card-no">{record.caseNumber ?? '无案号'}</span>
              <span className="rail-card-title" title={record.caseName}>{record.caseName}</span>
            </span>
            <span className="rail-card-meta">
              <span title={record.primaryClientName ?? undefined}>{record.primaryClientName ?? record.caseType}</span>
              <StatusBadge status={record.status} />
              {record.hearingDate && <span className={`rail-due ${tone}`} title={'开庭 ' + record.hearingDate}>{tone === 'late' ? '已逾期 ' : ''}{record.hearingDate.slice(5)}</span>}
            </span>
          </button>;
        })}
    </div>
    <p className="rail-hint" aria-hidden="true">↑↓ 切换 · Enter 打开</p>
    <div className="rail-pagination">
      <span>共 {result.total} 项 · 第 {page}/{pages} 页</span>
      <div>
        <button type="button" className="icon-button" title="上一页" aria-label="上一页" disabled={page <= 1} onClick={() => setRequest((current) => ({ ...current, offset: Math.max(0, current.offset - current.limit) }))}><ChevronLeft size={16} /></button>
        <button type="button" className="icon-button" title="下一页" aria-label="下一页" disabled={page >= pages} onClick={() => setRequest((current) => ({ ...current, offset: current.offset + current.limit }))}><ChevronRight size={16} /></button>
      </div>
    </div>
  </aside>;
}
