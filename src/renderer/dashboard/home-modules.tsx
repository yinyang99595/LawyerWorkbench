import { type ReactElement, useState } from 'react';
import { BriefcaseBusiness, Clock, FolderOpen, Target, Users } from 'lucide-react';
import type { CaseDashboard, CaseRecord } from '../../shared/cases';
import type { ClientDashboard } from '../../shared/clients';
import type { DocumentRecord } from '../../shared/documents';
import { actions, type QuickAction, type Visit } from '../components/quick-actions';
import type { CaseDetailTab } from '../cases/case-detail';
import { hearingLabel } from '../cases/date-labels';
import type { VisitResumeInfo } from './visit-resume';

export type DashboardVisit = Visit & { name: string; resume?: VisitResumeInfo };

export interface EvidenceDashboardData {
  evidenceCount: number; pendingEvidenceCount: number; issueCount: number; unresolvedIssueCount: number;
  recentEvidence: Array<{ id: string; case_id: string; case_name: string; title: string }>;
  recentIssues: Array<{ id: string; case_id: string; case_name: string; title: string }>;
}

export interface HomeData {
  dashboard?: CaseDashboard;
  clientDashboard?: ClientDashboard;
  evidenceDashboard?: EvidenceDashboardData;
  recentDocuments?: DocumentRecord[];
  visits?: DashboardVisit[];
}

export interface HomeHandlers {
  create(action: QuickAction): void;
  openVisit(visit: Visit): void;
  /** 首页续办入口：返回 false 表示暂时失败，入口保留可原地重试。 */
  resumeVisit?(visit: DashboardVisit): Promise<boolean>;
  openSchedule(id: string, startAt?: string): void;
  onOpen(record: CaseRecord): void;
  onBrowse(): void;
  onBrowseClients(): void;
  onOpenClient(id: string): void;
  openCaseTarget(caseId: string, tab: CaseDetailTab, targetId?: string): void;
  completeTask(deadline: CaseDashboard['deadlines'][number], origin?: HTMLElement): void;
  /** 成功完成后正在做短暂退场动画的任务 ID。 */
  leavingTaskIds?: ReadonlySet<string>;
  finishTaskLeave?(taskId: string): void;
  /** 跳转到任务与日历,用于期限类 KPI 磁贴。 */
  onOpenTasks?(): void;
}

type ModuleProps = { data: HomeData; handlers: HomeHandlers; busyTaskIds?: ReadonlySet<string> };

const formatDateTime = (value: string): string => value.replace('T', ' ').slice(0, 16);

function TaskRow({ task, today, handlers, busyTaskIds }: { task: CaseDashboard['deadlines'][number]; today: string; handlers: HomeHandlers; busyTaskIds?: ReadonlySet<string> }): ReactElement {
  const late = task.dueDate < today;
  const leaving = Boolean(handlers.leavingTaskIds?.has(task.id));
  const busy = Boolean(busyTaskIds?.has(task.id));
  const removing = leaving || busy;
  return <div
    className={leaving ? 'work-row is-leaving' : 'work-row'}
    data-task-id={task.id}
    data-leaving={leaving ? 'true' : undefined}
    onAnimationEnd={(event) => {
      if (leaving && event.target === event.currentTarget) handlers.finishTaskLeave?.(task.id);
    }}
  >
    <input type="checkbox" data-task-checkbox="true" checked={false} disabled={busy || leaving} aria-label={'完成' + task.title} onChange={(event) => handlers.completeTask(task, event.currentTarget)} />
    <button className="dashboard-case-row" disabled={removing} onClick={() => { if (task.caseId) handlers.openCaseTarget(task.caseId, 'tasks', task.id); else handlers.openSchedule(task.id); }}>
      <span><strong>{task.title}</strong><small>{task.caseName ?? '未关联案件'}</small></span>
      <time className={late ? 'late' : 'soon'}>{task.dueDate}</time>
    </button>
  </div>;
}

/**
 * 首屏固定的 4 枚紧凑 KPI 磁贴(方案 D)。
 * 今日期限磁贴在确有到期事项时才使用警示样式,避免"0 也报警"的噪音。
 */
export function HomeKpiTiles({ data, handlers }: ModuleProps): ReactElement {
  const dashboard = data.dashboard;
  const clients = data.clientDashboard;
  const today = dashboard?.today ?? '';
  const deadlines = dashboard?.deadlines ?? [];
  const todayCount = deadlines.filter((task) => task.dueDate === today).length;
  const overdue = deadlines.filter((task) => task.dueDate < today).length;
  const upcoming = deadlines.filter((task) => task.dueDate > today).length;
  const earliest = deadlines.filter((task) => task.dueDate === today)[0];
  const nextDue = deadlines.filter((task) => task.dueDate > today)[0];
  const recentClientCount = clients?.recentUpdatedClients?.length ?? 0;
  const openTasks = handlers.onOpenTasks ?? handlers.onBrowse;
  return <div className="kpi-row">
    <button type="button" className="kpi-tile" onClick={handlers.onBrowse}>
      <span className="kpi-label"><BriefcaseBusiness size={14} aria-hidden="true" /> 在办案件</span>
      <span className="kpi-value">{dashboard?.currentCaseCount ?? 0}</span>
      <span className="kpi-sub">进行中 {dashboard?.inProgressCaseCount ?? 0} 件</span>
    </button>
    <button type="button" className={todayCount > 0 ? 'kpi-tile hot' : overdue > 0 ? 'kpi-tile alert' : 'kpi-tile'} onClick={openTasks}>
      <span className="kpi-label"><Clock size={14} aria-hidden="true" /> 今日期限{overdue > 0 && <em className="kpi-flag">逾期 {overdue}</em>}</span>
      <span className="kpi-value">{todayCount}</span>
      <span className="kpi-sub">{todayCount > 0 ? '最早 ' + (earliest?.dueDate ?? '') : '今日暂无到期期限'}</span>
    </button>
    <button type="button" className="kpi-tile" onClick={openTasks}>
      <span className="kpi-label"><Target size={14} aria-hidden="true" /> 7 天内到期</span>
      <span className="kpi-value">{upcoming}</span>
      <span className="kpi-sub">{upcoming > 0 ? '最近 ' + (nextDue?.dueDate ?? '') : '近七天无到期事项'}</span>
    </button>
    <button type="button" className="kpi-tile" onClick={handlers.onBrowseClients}>
      <span className="kpi-label"><Users size={14} aria-hidden="true" /> 客户总数</span>
      <span className="kpi-value">{clients?.totalClientCount ?? 0}</span>
      <span className="kpi-sub">{recentClientCount > 0 ? '近期更新 ' + recentClientCount + ' 位' : '暂无近期更新'}</span>
    </button>
  </div>;
}

export function TimelineModule({ data, handlers, busyTaskIds }: ModuleProps): ReactElement {
  const dashboard = data.dashboard;
  if (!dashboard) return <p className="table-message">正在加载今日安排...</p>;
  const todayTasks = dashboard.deadlines.filter(task => task.dueDate === dashboard.today);
  const appointments = dashboard.appointments ?? [];
  return <>
    {!todayTasks.length && !appointments.length && <p className="subtle-empty">今天暂无日程或截止事项。</p>}
    {todayTasks.map(task => <TaskRow key={task.id} task={task} today={dashboard.today} handlers={handlers} busyTaskIds={busyTaskIds} />)}
    {appointments.map(event => <button className="dashboard-case-row" key={event.id} onClick={() => handlers.openSchedule(event.id, event.startAt)}>
      <span>{event.title}<small>{event.caseName ?? '未关联案件'}</small></span>{new Date(event.startAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
    </button>)}
  </>;
}

export function DeadlinesModule({ data, handlers, busyTaskIds }: ModuleProps): ReactElement {
  const dashboard = data.dashboard;
  if (!dashboard) return <p className="table-message">正在加载到期事项...</p>;
  const overdue = dashboard.deadlines.filter(task => task.dueDate < dashboard.today);
  const soon = dashboard.deadlines.filter(task => task.dueDate > dashboard.today);
  const todayCount = dashboard.deadlines.filter(task => task.dueDate === dashboard.today).length;
  return <>
    <div className="deadline-summary">
      <span>今日待办 <strong>{todayCount}</strong></span>
      <span className="late">已逾期 <strong>{overdue.length}</strong></span>
      <span className="soon">临近截止 · 7 天 <strong>{soon.length}</strong></span>
      <span>近期庭审 · 30 天 <strong>{dashboard.upcomingHearings.length}</strong></span>
    </div>
    {overdue.length > 0 && <><h3 className="late">已逾期</h3>{overdue.map(task => <TaskRow key={task.id} task={task} today={dashboard.today} handlers={handlers} busyTaskIds={busyTaskIds} />)}</>}
    {soon.length > 0 && <><h3 className="soon">临近截止</h3>{soon.map(task => <TaskRow key={task.id} task={task} today={dashboard.today} handlers={handlers} busyTaskIds={busyTaskIds} />)}</>}
    {!overdue.length && !soon.length && todayCount === 0 && <p className="subtle-empty">近七天暂无到期事项。</p>}
  </>;
}

export function RecentVisitsModule({ data, handlers }: ModuleProps): ReactElement {
  const visits = data.visits ?? [];
  if (!visits.length) return <p className="subtle-empty">暂无最近访问记录。打开的案件会出现在这里,便于回到上次进度。</p>;
  return <div className="dashboard-case-list">{visits.map(visit =>
    visit.type === '案件' && visit.resume
      ? <ResumeVisitRow key={visit.type + visit.id} visit={visit} handlers={handlers} />
      : <button className="dashboard-case-row" key={visit.type + visit.id} onClick={() => handlers.openVisit(visit)}>
        {visit.name}<small>{visit.type}</small>
      </button>)}</div>;
}

/** 续办入口：点击即回到上次的页签与记录；失败时入口原地保留并提示重试。 */
function ResumeVisitRow({ visit, handlers }: { visit: DashboardVisit; handlers: HomeHandlers }): ReactElement {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const resume = visit.resume;
  if (!resume) return <button className="dashboard-case-row" onClick={() => handlers.openVisit(visit)}>{visit.name}<small>{visit.type}</small></button>;
  const record = resume.record;
  const hasTitle = Boolean(record && record.title);
  const missing = Boolean(record && !record.title && !resume.unresolved);
  const label = hasTitle
    ? `继续查看 · ${visit.name} / ${resume.tabLabel} / ${record?.title}`
    : `继续查看 · ${visit.name} / ${resume.tabLabel}${missing ? '（原记录已移除）' : ''}`;
  const hint = failed ? '暂时无法打开上次的位置，入口已保留，点击重试'
    : resume.unresolved ? '上次位置暂时无法读取，点击再试一次'
      : missing ? '原记录已移除，将回到本案列表'
        : record && !record.title ? '正在读取上次的记录…' : '回到上次的页签与记录';
  const open = async () => {
    if (busy) return;
    setBusy(true); setFailed(false);
    try {
      const ok = handlers.resumeVisit ? await handlers.resumeVisit(visit) : (handlers.openVisit(visit), true);
      if (!ok) setFailed(true);
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  return <button className="dashboard-case-row resume-visit-row" onClick={() => void open()} disabled={busy}>
    <span><strong>{label}</strong><small>{visit.type} · {hint}</small></span>
    <span>{busy ? '正在打开…' : '继续'}</span>
  </button>;
}

export function RecentCasesModule({ data, handlers }: ModuleProps): ReactElement {
  const cases = data.dashboard?.recentCases ?? [];
  if (!cases.length) return <p className="subtle-empty">暂无最近案件。</p>;
  return <div className="dashboard-case-list">{cases.map(record =>
    <button className="dashboard-case-row" key={record.id} onClick={() => handlers.onOpen(record)}>
      <span><strong>{record.caseName}</strong><small>{record.caseNumber ?? record.court ?? '—'}</small></span>
      <span>{formatDateTime(record.updatedAt)}</span>
    </button>)}</div>;
}

export function RecentDocumentsModule({ data, handlers }: ModuleProps): ReactElement {
  const documents = data.recentDocuments ?? [];
  if (!documents.length) return <p className="subtle-empty">暂无最近文书。</p>;
  return <div className="dashboard-case-list">{documents.map(record =>
    <button className="dashboard-case-row" key={record.id} onClick={() => handlers.openCaseTarget(record.caseId, 'documents', record.id)}>
      <span><strong>{record.title}</strong><small>{record.caseName} · {record.documentType}</small></span>
      <span>{formatDateTime(record.updatedAt)}</span>
    </button>)}</div>;
}

export function HearingsModule({ data, handlers }: ModuleProps): ReactElement {
  const hearings = data.dashboard?.upcomingHearings ?? [];
  const today = data.dashboard?.today ?? '';
  if (!hearings.length) return <p className="subtle-empty">近期暂无庭审。</p>;
  return <div className="dashboard-case-list">{hearings.map(record => {
    const label = hearingLabel(record.hearingDate, today);
    return <button key={record.id} className="dashboard-case-row" onClick={() => handlers.onOpen(record)}>
      <span>{record.caseName}<small>{record.caseNumber ?? record.court}</small></span>{label ? label.text : record.hearingDate}
    </button>;
  })}</div>;
}

export function QuickActionsModule({ handlers }: ModuleProps): ReactElement {
  return <div className="work-actions">{actions.map(action =>
    <button className="secondary-button" key={action} onClick={() => handlers.create(action)}>＋ {action}</button>)}</div>;
}

export function StatsModule({ data, handlers }: ModuleProps): ReactElement {
  const evidence = data.evidenceDashboard;
  return <div className="stat-grid">
    <button className="stat-card" onClick={handlers.onBrowse}><FolderOpen size={20} /><span>证据总数 / 待整理</span><strong>{evidence?.evidenceCount ?? 0} / {evidence?.pendingEvidenceCount ?? 0}</strong></button>
    <button className="stat-card" onClick={handlers.onBrowse}><FolderOpen size={20} /><span>争议焦点 / 未解决</span><strong>{evidence?.issueCount ?? 0} / {evidence?.unresolvedIssueCount ?? 0}</strong></button>
  </div>;
}

export function RecentMaterialsModule({ data, handlers }: ModuleProps): ReactElement {
  const evidence = data.evidenceDashboard;
  const recentEvidence = evidence?.recentEvidence ?? [];
  const recentIssues = evidence?.recentIssues ?? [];
  if (!recentEvidence.length && !recentIssues.length) return <p className="subtle-empty">暂无证据或争议焦点记录。</p>;
  return <>
    <h3>最近新增证据</h3>
    {recentEvidence.length === 0 ? <p className="subtle-empty">暂无证据</p> : <div className="dashboard-case-list">{recentEvidence.map(item =>
      <button className="dashboard-case-row" key={item.id} onClick={() => handlers.openCaseTarget(item.case_id, 'evidence', item.id)}>
        <span><strong>{item.title}</strong><small>案件：{item.case_name}</small></span>
      </button>)}</div>}
    <h3>最近新增争议焦点</h3>
    {recentIssues.length === 0 ? <p className="subtle-empty">暂无争议焦点</p> : <div className="dashboard-case-list">{recentIssues.map(item =>
      <button className="dashboard-case-row" key={item.id} onClick={() => handlers.openCaseTarget(item.case_id, 'issues', item.id)}>
        <span><strong>{item.title}</strong><small>案件：{item.case_name}</small></span>
      </button>)}</div>}
  </>;
}

export function RecentClientsModule({ data, handlers }: ModuleProps): ReactElement {
  const clients = data.clientDashboard?.recentUpdatedClients ?? [];
  if (!clients.length) return <p className="subtle-empty">暂无客户。</p>;
  return <div className="dashboard-case-list">{clients.map(client =>
    <button className="dashboard-case-row" key={client.id} onClick={() => handlers.onOpenClient(client.id)}>
      <span><strong>{client.name}</strong><small>{client.clientType}</small></span>
      <span>{client.caseCount} 件案件</span>
    </button>)}</div>;
}