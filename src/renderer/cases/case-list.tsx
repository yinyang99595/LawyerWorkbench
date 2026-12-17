import { usePageState } from '../components/page-state';
import { type FormEvent, type ReactElement, useEffect, useState } from 'react';
import { Archive, ChevronLeft, ChevronRight, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { CASE_STATUSES, CASE_TYPES, type CaseListRequest, type CaseListResult, type CaseRecord, type CaseStatus } from '../../shared/cases';

interface CaseListProps {
  initialQuery?: string;
  onCreate(): void;
  onOpen(record: CaseRecord): void;
}

export function CaseList({ initialQuery = '', onCreate, onOpen }: CaseListProps): ReactElement {
  const [request, setRequest] = usePageState<CaseListRequest>('request', { query: initialQuery, scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 });
  const [queryDraft, setQueryDraft] = usePageState('queryDraft', initialQuery);
  const [result, setResult] = useState<CaseListResult>({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    if (!window.lawyerWorkbench) { setLoading(false); setError('当前页面未连接桌面端。'); return; }
    setLoading(true);
    setError(undefined);
    void window.lawyerWorkbench.cases.list(request).then(next => {
      if (!active) return;
      if (request.offset && request.offset >= next.total) {
        setRequest({ ...request, offset: Math.max(0, Math.ceil(next.total / request.limit) - 1) * request.limit });
      } else setResult(next);
    }).catch(() => { if (active) setError('案件列表加载失败，请稍后重试。'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, setRequest]);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setRequest((current) => ({ ...current, query: queryDraft.trim(), offset: 0 })); };
  const setScope = (scope: CaseListRequest['scope']) => setRequest((current) => ({ ...current, scope, offset: 0 }));
  const page = Math.floor(request.offset / request.limit) + 1;
  const pages = Math.max(1, Math.ceil(result.total / request.limit));

  return <section className="case-list-page">
    <div className="page-heading">
      <div><p className="eyebrow">案件管理</p><h1>{request.scope === 'deleted' ? '已删除案件' : request.scope === 'archived' ? '已归档案件' : '案件'}</h1></div>
      <button className="primary-button" type="button" onClick={onCreate}><Plus size={17} aria-hidden="true" /> 新建案件</button>
    </div>
    <div className="list-toolbar">
      <form className="case-search" onSubmit={submitSearch}><Search size={17} aria-hidden="true" /><input value={queryDraft} onChange={(event) => setQueryDraft(event.target.value)} placeholder="搜索案件名称、案号或法院" /><button type="submit">搜索</button></form>
      <select value={request.status ?? ''} onChange={(event) => setRequest((current) => ({ ...current, status: (event.target.value || undefined) as CaseStatus | undefined, offset: 0 }))}><option value="">全部状态</option>{CASE_STATUSES.map((status) => <option key={status}>{status}</option>)}</select>
      <select value={request.caseType ?? ''} onChange={(event) => setRequest((current) => ({ ...current, caseType: event.target.value || undefined, offset: 0 }))}><option value="">全部类型</option>{CASE_TYPES.map((type) => <option key={type}>{type}</option>)}</select>
      <select value={request.sortBy} onChange={(event) => setRequest((current) => ({ ...current, sortBy: event.target.value as CaseListRequest['sortBy'], offset: 0 }))}><option value="updatedAt">按更新时间</option><option value="createdAt">按创建时间</option><option value="hearingDate">按开庭日期</option></select>
    </div>
    <div className="list-scope-tabs">
      <button className="text-button" onClick={() => { setQueryDraft(''); setRequest({ scope: request.scope, query: '', sortBy: 'updatedAt', sortDirection: 'desc', offset: 0, limit: request.limit }); }}>清空筛选</button>
      <button className={request.scope === 'active' ? 'scope-tab active' : 'scope-tab'} onClick={() => setScope('active')} type="button">当前案件</button>
      <button className={request.scope === 'archived' ? 'scope-tab active' : 'scope-tab'} onClick={() => setScope('archived')} type="button"><Archive size={15} /> 已归档</button>
      <button className={request.scope === 'deleted' ? 'scope-tab active' : 'scope-tab'} onClick={() => setScope('deleted')} type="button"><Trash2 size={15} /> 已删除</button>
    </div>
    {error ? <p className="form-error">{error}</p> : loading ? <p className="table-message">正在加载案件...</p> : result.items.length === 0 ? <><span>共 0 项</span><EmptyCases onCreate={onCreate} /></> : <>
      <div className="case-table-wrap"><table className="case-table"><thead><tr><th>案件名称</th><th>案号</th><th>类型</th><th>状态</th><th>法院</th><th>开庭日期</th><th>更新时间</th></tr></thead><tbody>{result.items.map((record) => <tr key={record.id} onClick={() => onOpen(record)}><td title={record.caseName}><strong>{record.caseName}</strong></td><td title={record.caseNumber ?? undefined}>{record.caseNumber ?? '—'}</td><td>{record.caseType}</td><td><StatusBadge status={record.status} /></td><td title={record.court ?? undefined}>{record.court ?? '—'}</td><td>{record.hearingDate ?? '—'}</td><td>{formatDateTime(record.updatedAt)}</td></tr>)}</tbody></table></div>
      <div className="pagination"><span>共 {result.total} 项，第 {page}/{pages} 页</span><div><button type="button" className="icon-button" title="上一页" disabled={page <= 1} onClick={() => setRequest((current) => ({ ...current, offset: Math.max(0, current.offset - current.limit) }))}><ChevronLeft size={18} /></button><button type="button" className="icon-button" title="下一页" disabled={page >= pages} onClick={() => setRequest((current) => ({ ...current, offset: current.offset + current.limit }))}><ChevronRight size={18} /></button></div></div>
    </>}
  </section>;
}

export function StatusBadge({ status }: { status: string }): ReactElement { return <span className={`status-pill status-${status}`}>{status}</span>; }

function EmptyCases({ onCreate }: { onCreate(): void }): ReactElement { return <div className="empty-state"><RotateCcw size={26} aria-hidden="true" /><h2>暂无案件</h2><p>创建第一项案件后，即可在这里查看和管理案件进展。</p><button type="button" className="primary-button" onClick={onCreate}><Plus size={17} /> 新建案件</button></div>; }

function formatDateTime(value: string): string { return value.replace('T', ' ').slice(0, 16); }
