import { type ReactElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { TaskRecord, CalendarEventRecord } from '../../shared/tasks';
import type { CaseRecord } from '../../shared/cases';
import type { ClientRecord } from '../../shared/clients';
import type { DocumentRecord } from '../../shared/documents';
import type { CaseDetailTab } from '../cases/case-detail';

interface SearchEvidenceResult { id: string; case_id: string; case_name: string; title: string; evidence_type: string; status: string; }
interface SearchIssueResult { id: string; case_id: string; case_name: string; title: string; status: string; priority: string; }

export interface SearchNavigationItem {
  id: string;
  type: string;
  name: string;
}

interface Props {
  query: string;
  activeIndex?: number;
  selectionStatus?: string;
  onItemsChange?(items: SearchNavigationItem[]): void;
  onOpenCase(record: CaseRecord): void;
  onOpenClient(record: ClientRecord): void;
  onOpenCaseWorkspace(caseId: string, tab: CaseDetailTab, id: string): Promise<boolean>;
  onSchedule(id: string, startAt?: string): void;
}

export function GlobalSearchResults({ query, activeIndex = -1, selectionStatus, onItemsChange, onOpenCase, onOpenClient, onOpenCaseWorkspace, onSchedule }: Props): ReactElement {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [events, setEvents] = useState<CalendarEventRecord[]>([]);
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [evidence, setEvidence] = useState<SearchEvidenceResult[]>([]);
  const [issues, setIssues] = useState<SearchIssueResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [navigationError, setNavigationError] = useState<string>();
  const [appliedQuery, setAppliedQuery] = useState<string>();
  const [updateTick, setUpdateTick] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    requestSeq.current += 1;
    const seq = requestSeq.current;
    if (!query) {
      setCases([]); setClients([]); setDocuments([]); setEvidence([]); setIssues([]); setTasks([]); setEvents([]);
      setLoading(false); setError(undefined); setNavigationError(undefined); setAppliedQuery(undefined); setUpdateTick(0);
      return undefined;
    }
    if (!window.lawyerWorkbench) { setError('当前页面未连接桌面端搜索服务。'); setLoading(false); return undefined; }
    setLoading(true); setError(undefined); setNavigationError(undefined);
    void Promise.all([
      window.lawyerWorkbench.cases.list({ query, scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 }),
      window.lawyerWorkbench.clients.list({ query, scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 }),
      window.lawyerWorkbench.documents.list({ query, scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 }),
      window.lawyerWorkbench.evidence.searchGlobal(query, 20),
      window.lawyerWorkbench.tasks.list({ query, scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 }),
      window.lawyerWorkbench.calendar.search(query)
    ]).then(([caseResult, clientResult, documentResult, evidenceResult, taskResult, eventResult]) => {
      if (seq !== requestSeq.current) return;
      const result = evidenceResult as { evidence: SearchEvidenceResult[]; issues: SearchIssueResult[] };
      setTasks(taskResult.items); setEvents(eventResult);
      setCases(caseResult.items); setClients(clientResult.items); setDocuments(documentResult.items); setEvidence(result.evidence); setIssues(result.issues);
      setAppliedQuery(query);
      setUpdateTick((current) => current + 1);
    }).catch(() => {
      if (seq === requestSeq.current) setError('搜索失败，请稍后重试。');
    }).finally(() => {
      if (seq === requestSeq.current) setLoading(false);
    });
    return () => { if (seq === requestSeq.current) requestSeq.current += 1; };
  }, [query]);

  const openWorkspace = async (caseId: string, tab: CaseDetailTab, id: string) => {
    setNavigationError(undefined);
    if (!await onOpenCaseWorkspace(caseId, tab, id)) {
      setNavigationError('无法打开关联案件或对应工作区，请刷新后重试。');
    }
  };

  const navigationItems = useMemo<SearchNavigationItem[]>(() => {
    const items: SearchNavigationItem[] = [];
    for (const record of cases) items.push({ id: `search-result-case-${record.id}`, type: '案件', name: record.caseName });
    for (const client of clients) items.push({ id: `search-result-client-${client.id}`, type: '客户', name: client.name });
    for (const document of documents) items.push({ id: `search-result-document-${document.id}`, type: '文书', name: document.title });
    for (const item of evidence) items.push({ id: `search-result-evidence-${item.id}`, type: '证据', name: item.title });
    for (const item of issues) items.push({ id: `search-result-issue-${item.id}`, type: '争议焦点', name: item.title });
    for (const item of tasks) items.push({ id: `search-result-task-${item.id}`, type: '任务', name: item.title });
    for (const item of events) items.push({ id: `search-result-event-${item.id}`, type: '日程', name: item.title });
    return items;
  }, [cases, clients, documents, evidence, issues, tasks, events]);

  // 使用 layout effect，确保结果进入 DOM 的同一提交内上层即可拿到可导航条目（键盘不依赖下一帧）。
  useLayoutEffect(() => {
    onItemsChange?.(navigationItems);
  }, [navigationItems, onItemsChange]);

  useLayoutEffect(() => () => { onItemsChange?.([]); }, [onItemsChange]);

  const itemIndexById = useMemo(() => new Map(navigationItems.map((item, index) => [item.id, index])), [navigationItems]);
  const isCurrent = (id: string) => {
    const index = itemIndexById.get(id);
    return index !== undefined && index === activeIndex;
  };

  const effectiveQuery = appliedQuery ?? query;
  const highlight = (text: string) => {
    if (!effectiveQuery) return text;
    const escaped = effectiveQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.split(new RegExp('(' + escaped + ')', 'gi')).map((part, index) =>
      index % 2 ? <mark key={index}>{part}</mark> : part);
  };
  const count = tasks.length + events.length + cases.length + clients.length + documents.length + evidence.length + issues.length;
  if (!query) return <section className="case-list-page"><div className="page-heading"><div><p className="eyebrow">全局搜索</p><h1>搜索</h1></div></div><div className="empty-state"><Search size={26} /><h2>输入关键词开始搜索</h2><p>可搜索案件、客户、文书、证据或争议焦点。</p></div></section>;
  return <section className="case-list-page"><div className="page-heading"><div><p className="eyebrow">全局搜索</p><h1>“{effectiveQuery}”的搜索结果</h1>{selectionStatus && <p className="search-selection-status" role="status">{selectionStatus}</p>}</div>{loading && count > 0 && <span className="search-updating" role="status">正在更新…</span>}</div>{error && <p className="form-error">{error}</p>}{navigationError && <p className="form-error">{navigationError}</p>}{loading && count === 0 ? <p className="table-message">正在搜索...</p> : !error && !loading && count === 0 ? <div className="empty-state"><Search size={26} /><h2>未找到结果</h2><p>可尝试使用案件、客户、文书、证据或争议焦点关键词搜索。</p></div> : count > 0 ? <div key={`${appliedQuery ?? ''}-${updateTick}`} className="search-result-groups search-results-enter" aria-busy={loading}>
    {cases.length > 0 && <section className="detail-section"><h2>案件</h2>{cases.map((record) => <button id={`search-result-case-${record.id}`} aria-current={isCurrent(`search-result-case-${record.id}`) ? 'true' : undefined} className="dashboard-case-row" key={record.id} onClick={() => onOpenCase(record)}><span><strong>{highlight(record.caseName)}</strong><small>{highlight(record.caseNumber ?? '案件')} · {record.status}</small></span></button>)}</section>}
    {clients.length > 0 && <section className="detail-section"><h2>客户</h2>{clients.map((client) => <button id={`search-result-client-${client.id}`} aria-current={isCurrent(`search-result-client-${client.id}`) ? 'true' : undefined} className="dashboard-case-row" key={client.id} onClick={() => onOpenClient(client)}><span><strong>{highlight(client.name)}</strong><small>{client.clientType}</small></span></button>)}</section>}
    {documents.length > 0 && <section className="detail-section"><h2>文书</h2>{documents.map((document) => <button id={`search-result-document-${document.id}`} aria-current={isCurrent(`search-result-document-${document.id}`) ? 'true' : undefined} className="dashboard-case-row" key={document.id} onClick={() => void openWorkspace(document.caseId, 'documents', document.id)}><span><strong>[文书] {highlight(document.title)}</strong><small>案件：{document.caseName} · {document.documentType}</small></span><span>{document.status}</span></button>)}</section>}
    {evidence.length > 0 && <section className="detail-section"><h2>证据</h2>{evidence.map((item) => <button id={`search-result-evidence-${item.id}`} aria-current={isCurrent(`search-result-evidence-${item.id}`) ? 'true' : undefined} className="dashboard-case-row" key={item.id} onClick={() => void openWorkspace(item.case_id, 'evidence', item.id)}><span><strong>[证据] {highlight(item.title)}</strong><small>案件：{item.case_name} · {item.evidence_type}</small></span><span>{item.status}</span></button>)}</section>}
    {issues.length > 0 && <section className="detail-section"><h2>争议焦点</h2>{issues.map((item) => <button id={`search-result-issue-${item.id}`} aria-current={isCurrent(`search-result-issue-${item.id}`) ? 'true' : undefined} className="dashboard-case-row" key={item.id} onClick={() => void openWorkspace(item.case_id, 'issues', item.id)}><span><strong>[争议焦点] {highlight(item.title)}</strong><small>案件：{item.case_name}</small></span><span>{item.status}</span></button>)}</section>}
    {(tasks.length > 0 || events.length > 0) && <section className="detail-section"><h2>任务与日程</h2>
      {tasks.map(item => <button id={`search-result-task-${item.id}`} aria-current={isCurrent(`search-result-task-${item.id}`) ? 'true' : undefined} className="dashboard-case-row" key={item.id} onClick={() => onSchedule(item.id)}>
        <span><strong>[任务] {highlight(item.title)}</strong><small>{item.caseName ?? '未关联案件'} · {item.dueDate ?? '无截止日'}</small></span>{item.status}
      </button>)}
      {events.map(item => <button id={`search-result-event-${item.id}`} aria-current={isCurrent(`search-result-event-${item.id}`) ? 'true' : undefined} className="dashboard-case-row" key={item.id} onClick={() => onSchedule(item.id, item.startAt)}>
        <span><strong>[日程] {highlight(item.title)}</strong><small>{item.caseName ?? '未关联案件'} · {new Date(item.startAt).toLocaleString('zh-CN')}</small></span>{item.eventType}
      </button>)}
    </section>}
  </div> : null}</section>;
}
