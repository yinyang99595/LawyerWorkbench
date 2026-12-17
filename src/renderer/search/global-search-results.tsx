import { type ReactElement, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import type { TaskRecord, CalendarEventRecord } from '../../shared/tasks';
import type { CaseRecord } from '../../shared/cases';
import type { ClientRecord } from '../../shared/clients';
import type { DocumentRecord } from '../../shared/documents';
import type { CaseDetailTab } from '../cases/case-detail';

interface SearchEvidenceResult { id: string; case_id: string; case_name: string; title: string; evidence_type: string; status: string; }
interface SearchIssueResult { id: string; case_id: string; case_name: string; title: string; status: string; priority: string; }

interface Props {
  query: string;
  onOpenCase(record: CaseRecord): void;
  onOpenClient(record: ClientRecord): void;
  onOpenCaseWorkspace(caseId: string, tab: CaseDetailTab, id: string): Promise<boolean>;
  onSchedule(id: string, startAt?: string): void;
}

export function GlobalSearchResults({ query, onOpenCase, onOpenClient, onOpenCaseWorkspace, onSchedule }: Props): ReactElement {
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

  useEffect(() => {
    if (!query) {
      setCases([]); setClients([]); setDocuments([]); setEvidence([]); setIssues([]); setLoading(false); setError(undefined); setNavigationError(undefined);
      return;
    }
    if (!window.lawyerWorkbench) { setError('当前页面未连接桌面端搜索服务。'); setLoading(false); return; }
    let active = true;
    setLoading(true); setError(undefined); setNavigationError(undefined);
    void Promise.all([
      window.lawyerWorkbench.cases.list({ query, scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 }),
      window.lawyerWorkbench.clients.list({ query, scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 }),
      window.lawyerWorkbench.documents.list({ query, scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 }),
      window.lawyerWorkbench.evidence.searchGlobal(query, 20),
      window.lawyerWorkbench.tasks.list({ query, scope: 'all', sortBy: 'updatedAt', sortDirection: 'desc', limit: 20, offset: 0 }),
      window.lawyerWorkbench.calendar.search(query)
    ]).then(([caseResult, clientResult, documentResult, evidenceResult, taskResult, eventResult]) => {
      if (!active) return;
      const result = evidenceResult as { evidence: SearchEvidenceResult[]; issues: SearchIssueResult[] };
      setTasks(taskResult.items); setEvents(eventResult);
      setCases(caseResult.items); setClients(clientResult.items); setDocuments(documentResult.items); setEvidence(result.evidence); setIssues(result.issues);
    }).catch(() => { if (active) setError('搜索失败，请稍后重试。'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [query]);

  const openWorkspace = async (caseId: string, tab: CaseDetailTab, id: string) => {
    setNavigationError(undefined);
    if (!await onOpenCaseWorkspace(caseId, tab, id)) {
      setNavigationError('无法打开关联案件或对应工作区，请刷新后重试。');
    }
  };

  const highlight = (text: string) => {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.split(new RegExp('(' + escaped + ')', 'gi')).map((part, index) =>
      index % 2 ? <mark key={index}>{part}</mark> : part);
  };
  const count = tasks.length + events.length + cases.length + clients.length + documents.length + evidence.length + issues.length;
  if (!query) return <section className="case-list-page"><div className="page-heading"><div><p className="eyebrow">全局搜索</p><h1>搜索</h1></div></div><div className="empty-state"><Search size={26} /><h2>输入关键词开始搜索</h2><p>可搜索案件、客户、文书、证据或争议焦点。</p></div></section>;
  return <section className="case-list-page"><div className="page-heading"><div><p className="eyebrow">全局搜索</p><h1>“{query}”的搜索结果</h1></div></div>{error && <p className="form-error">{error}</p>}{navigationError && <p className="form-error">{navigationError}</p>}{loading ? <p className="table-message">正在搜索...</p> : !error && count === 0 ? <div className="empty-state"><Search size={26} /><h2>未找到结果</h2><p>可尝试使用案件、客户、文书、证据或争议焦点关键词搜索。</p></div> : <div className="search-result-groups">
    {cases.length > 0 && <section className="detail-section"><h2>案件</h2>{cases.map((record) => <button className="dashboard-case-row" key={record.id} onClick={() => onOpenCase(record)}><span><strong>{highlight(record.caseName)}</strong><small>{highlight(record.caseNumber ?? '案件')} · {record.status}</small></span></button>)}</section>}
    {clients.length > 0 && <section className="detail-section"><h2>客户</h2>{clients.map((client) => <button className="dashboard-case-row" key={client.id} onClick={() => onOpenClient(client)}><span><strong>{highlight(client.name)}</strong><small>{client.clientType}</small></span></button>)}</section>}
    {documents.length > 0 && <section className="detail-section"><h2>文书</h2>{documents.map((document) => <button className="dashboard-case-row" key={document.id} onClick={() => void openWorkspace(document.caseId, 'documents', document.id)}><span><strong>[文书] {highlight(document.title)}</strong><small>案件：{document.caseName} · {document.documentType}</small></span><span>{document.status}</span></button>)}</section>}
    {evidence.length > 0 && <section className="detail-section"><h2>证据</h2>{evidence.map((item) => <button className="dashboard-case-row" key={item.id} onClick={() => void openWorkspace(item.case_id, 'evidence', item.id)}><span><strong>[证据] {highlight(item.title)}</strong><small>案件：{item.case_name} · {item.evidence_type}</small></span><span>{item.status}</span></button>)}</section>}
    {issues.length > 0 && <section className="detail-section"><h2>争议焦点</h2>{issues.map((item) => <button className="dashboard-case-row" key={item.id} onClick={() => void openWorkspace(item.case_id, 'issues', item.id)}><span><strong>[争议焦点] {highlight(item.title)}</strong><small>案件：{item.case_name}</small></span><span>{item.status}</span></button>)}</section>}
    {(tasks.length > 0 || events.length > 0) && <section className="detail-section"><h2>任务与日程</h2>
      {tasks.map(item => <button className="dashboard-case-row" key={item.id} onClick={() => onSchedule(item.id)}>
        <span><strong>[任务] {highlight(item.title)}</strong><small>{item.caseName ?? '未关联案件'} · {item.dueDate ?? '无截止日'}</small></span>{item.status}
      </button>)}
      {events.map(item => <button className="dashboard-case-row" key={item.id} onClick={() => onSchedule(item.id, item.startAt)}>
        <span><strong>[日程] {highlight(item.title)}</strong><small>{item.caseName ?? '未关联案件'} · {new Date(item.startAt).toLocaleString('zh-CN')}</small></span>{item.eventType}
      </button>)}
    </section>}
  </div>}</section>;
}
