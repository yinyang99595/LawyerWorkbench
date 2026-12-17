import { usePageState } from '../components/page-state';
import { type FormEvent, type ReactElement, useEffect, useState } from 'react';
import { Archive, Plus, Search, Trash2 } from 'lucide-react';
import { CLIENT_TYPES, type ClientListRequest, type ClientListResult, type ClientRecord } from '../../shared/clients';

interface Props { initialQuery?: string; onCreate(): void; onOpen(client: ClientRecord): void; }
export function ClientList({ initialQuery = '', onCreate, onOpen }: Props): ReactElement {
  const [request, setRequest] = usePageState<ClientListRequest>('request', { query: initialQuery, scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 }); const [draft, setDraft] = usePageState('draft', initialQuery); const [result, setResult] = useState<ClientListResult>({ items: [], total: 0 }); const [loading, setLoading] = useState(true); const [error, setError] = useState<string>();
  useEffect(() => {
    let active = true;
    if (!window.lawyerWorkbench) { setLoading(false); setError('当前页面未连接桌面端。'); return; }
    setLoading(true);
    setError(undefined);
    void window.lawyerWorkbench.clients.list(request).then(next => {
      if (!active) return;
      if (request.offset && request.offset >= next.total) {
        setRequest({ ...request, offset: Math.max(0, Math.ceil(next.total / request.limit) - 1) * request.limit });
      } else setResult(next);
    }).catch(() => { if (active) setError('客户列表加载失败，请稍后重试。'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, setRequest]);

  const search = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setRequest((current) => ({ ...current, query: draft.trim(), offset: 0 })); };
  const setScope = (scope: ClientListRequest['scope']) => setRequest((current) => ({ ...current, scope, offset: 0 }));
  return <section className="case-list-page"><div className="page-heading"><div><p className="eyebrow">客户管理</p><h1>{request.scope === 'deleted' ? '已删除客户' : request.scope === 'archived' ? '已归档客户' : '客户'}</h1></div><button className="primary-button" onClick={onCreate}><Plus size={17} /> 新建客户</button></div><div className="list-toolbar"><form className="case-search" onSubmit={search}><Search size={17} /><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="搜索客户名称、电话或邮箱" /><button type="submit">搜索</button></form><select value={request.clientType ?? ''} onChange={(event) => setRequest((current) => ({ ...current, clientType: event.target.value || undefined, offset: 0 }))}><option value="">全部类型</option>{CLIENT_TYPES.map((type) => <option key={type}>{type}</option>)}</select><select value={request.sortBy} onChange={(event) => setRequest((current) => ({ ...current, sortBy: event.target.value as ClientListRequest['sortBy'], offset: 0 }))}><option value="updatedAt">按更新时间</option><option value="createdAt">按创建时间</option><option value="name">按名称</option><option value="caseCount">按关联案件数</option></select></div><div className="list-scope-tabs">
      <button className="text-button" onClick={() => { setDraft(''); setRequest({ scope: request.scope, query: '', sortBy: 'updatedAt', sortDirection: 'desc', offset: 0, limit: request.limit }); }}>清空筛选</button>
      {!loading && !error && <span>共 {result.total} 项</span>}<button className={request.scope === 'active' ? 'scope-tab active' : 'scope-tab'} onClick={() => setScope('active')}>当前客户</button><button className={request.scope === 'archived' ? 'scope-tab active' : 'scope-tab'} onClick={() => setScope('archived')}><Archive size={15} /> 已归档</button><button className={request.scope === 'deleted' ? 'scope-tab active' : 'scope-tab'} onClick={() => setScope('deleted')}><Trash2 size={15} /> 已删除</button></div>{error ? <p className="form-error">{error}</p> : loading ? <p className="table-message">正在加载客户...</p> : result.items.length === 0 ? <div className="empty-state"><h2>暂无客户</h2><p>创建客户后，可在案件中将其作为委托客户关联。</p><button className="primary-button" onClick={onCreate}><Plus size={17} /> 新建客户</button></div> : <div className="case-table-wrap"><table className="case-table"><thead><tr><th>客户名称</th><th>类型</th><th>电话</th><th>邮箱</th><th>关联案件</th><th>更新时间</th></tr></thead><tbody>{result.items.map((client) => <tr key={client.id} onClick={() => onOpen(client)}><td title={client.name}><strong>{client.name}</strong></td><td>{client.clientType}</td><td>{client.phone ?? '—'}</td><td title={client.email ?? undefined}>{client.email ?? '—'}</td><td>{client.caseCount}</td><td>{client.updatedAt.replace('T', ' ').slice(0, 16)}</td></tr>)}</tbody></table></div>}{result.total > request.limit && <div className="pagination">
    <button disabled={!request.offset} onClick={() => setRequest({ ...request, offset: request.offset - request.limit })}>上一页</button>
    第 {1 + request.offset / request.limit} 页
    <button disabled={request.offset + request.limit >= result.total} onClick={() => setRequest({ ...request, offset: request.offset + request.limit })}>下一页</button>
  </div>}</section>;
}
