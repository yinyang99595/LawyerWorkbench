import { usePageState } from '../components/page-state';
import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useEffect, useState } from 'react';
import { Archive, Plus, Search, Trash2 } from 'lucide-react';
import { CLIENT_TYPES, type ClientListRequest, type ClientListResult, type ClientRecord } from '../../shared/clients';
import { toActionableMessage } from '../../shared/errors';
import { LoadingAnnouncement, SkeletonList, useDelayedLoading } from '../components/skeleton';
import { CustomSelect } from '../components/custom-select';

interface Props { initialQuery?: string; onCreate(): void; onOpen(client: ClientRecord): void; }

export function ClientList({ initialQuery = '', onCreate, onOpen }: Props): ReactElement {
  const [request, setRequest] = usePageState<ClientListRequest>('request', { query: initialQuery, scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 });
  const [draft, setDraft] = usePageState('draft', initialQuery);
  const [result, setResult] = useState<ClientListResult>({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const showSkeleton = useDelayedLoading(loading);

  useEffect(() => {
    let active = true;
    if (!window.lawyerWorkbench) { setLoading(false); setError('当前页面未连接桌面端。'); return undefined; }
    setLoading(true);
    setError(undefined);
    void window.lawyerWorkbench.clients.list(request).then(next => {
      if (!active) return;
      if (request.offset && request.offset >= next.total) {
        setRequest({ ...request, offset: Math.max(0, Math.ceil(next.total / request.limit) - 1) * request.limit });
      } else setResult(next);
    }).catch((reason) => { if (active) setError(toActionableMessage(reason, '客户列表加载失败,请稍后重试。')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, setRequest]);

  const search = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setRequest((current) => ({ ...current, query: draft.trim(), offset: 0 })); };
  const setScope = (scope: ClientListRequest['scope']) => setRequest((current) => ({ ...current, scope, offset: 0 }));
  // 表格行同样要键盘可达:Tab 聚焦、Enter/Space 打开。
  const openWithKeyboard = (event: ReactKeyboardEvent<HTMLTableRowElement>, client: ClientRecord) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onOpen(client);
  };

  return <section className="case-list-page">
    <div className="page-heading"><div><p className="eyebrow">客户管理</p><h1>{request.scope === 'deleted' ? '已删除客户' : request.scope === 'archived' ? '已归档客户' : '客户'}</h1></div><button className="primary-button" onClick={onCreate}><Plus size={17} /> 新建客户</button></div>
    <div className="list-toolbar">
      <form className="case-search" onSubmit={search}><Search size={17} /><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="搜索客户名称、电话或邮箱" aria-label="搜索客户名称、电话或邮箱" /><button type="submit">搜索</button></form>
      <CustomSelect aria-label="按客户类型筛选" value={request.clientType ?? ''} options={[{ value: '', label: '全部类型' }, ...CLIENT_TYPES]} onChange={(clientType) => setRequest((current) => ({ ...current, clientType: clientType || undefined, offset: 0 }))} />
      <CustomSelect aria-label="客户排序方式" value={request.sortBy} options={[{ value: 'updatedAt', label: '按更新时间' }, { value: 'createdAt', label: '按创建时间' }, { value: 'name', label: '按名称' }, { value: 'caseCount', label: '按关联案件数' }]} onChange={(sortBy) => setRequest((current) => ({ ...current, sortBy: sortBy as ClientListRequest['sortBy'], offset: 0 }))} />
    </div>
    <div className="list-scope-bar">
      <div className="list-scope-meta">
        <button type="button" className="text-button" onClick={() => { setDraft(''); setRequest({ scope: request.scope, query: '', sortBy: 'updatedAt', sortDirection: 'desc', offset: 0, limit: request.limit }); }}>清空筛选</button>
        {!loading && !error && <span className="list-scope-count">共 {result.total} 项</span>}
      </div>
      <div className="list-scope-tabs">
      <button className={request.scope === 'active' ? 'scope-tab active' : 'scope-tab'} aria-pressed={request.scope === 'active'} onClick={() => setScope('active')}>当前客户</button>
      <button className={request.scope === 'archived' ? 'scope-tab active' : 'scope-tab'} aria-pressed={request.scope === 'archived'} onClick={() => setScope('archived')}><Archive size={15} /> 已归档</button>
      <button className={request.scope === 'deleted' ? 'scope-tab active' : 'scope-tab'} aria-pressed={request.scope === 'deleted'} onClick={() => setScope('deleted')}><Trash2 size={15} /> 已删除</button>
      </div>
    </div>
    {error ? <p className="form-error" role="alert">{error}</p> : showSkeleton ? <><LoadingAnnouncement message="正在加载客户" /><SkeletonList rows={6} variant="table" /></> : loading ? <LoadingAnnouncement message="正在加载客户" /> : result.items.length === 0 ? <div className="empty-state"><h2>暂无客户</h2><p>创建客户后,可在案件中将其作为委托客户关联。</p><button className="secondary-button" onClick={onCreate}><Plus size={17} /> 新建客户</button></div> : <div className="case-table-wrap"><table className="case-table"><thead><tr><th>客户名称</th><th>类型</th><th>电话</th><th>邮箱</th><th>关联案件</th><th>更新时间</th></tr></thead><tbody>{result.items.map((client) => <tr key={client.id} tabIndex={0} onClick={() => onOpen(client)} onKeyDown={(event) => openWithKeyboard(event, client)}><td title={client.name}><strong>{client.name}</strong></td><td>{client.clientType}</td><td>{client.phone ?? '—'}</td><td title={client.email ?? undefined}>{client.email ?? '—'}</td><td>{client.caseCount}</td><td>{client.updatedAt.replace('T', ' ').slice(0, 16)}</td></tr>)}</tbody></table></div>}
    {result.total > request.limit && <div className="pagination">
      <button disabled={!request.offset} onClick={() => setRequest({ ...request, offset: request.offset - request.limit })}>上一页</button>
      第 {1 + request.offset / request.limit} 页
      <button disabled={request.offset + request.limit >= result.total} onClick={() => setRequest({ ...request, offset: request.offset + request.limit })}>下一页</button>
    </div>}
  </section>;
}
