import { type FocusEvent as ReactFocusEvent, type PointerEvent as ReactPointerEvent, type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { BriefcaseBusiness, Clock, FolderOpen, Target, Users } from 'lucide-react';
import type { CaseDashboard, CaseRecord } from '../../shared/cases';
import type { ClientDashboard } from '../../shared/clients';
import type { DocumentRecord } from '../../shared/documents';
import { actions, type QuickAction, type Visit } from '../components/quick-actions';
import type { CaseDetailTab } from '../cases/case-detail';
import { hearingLabel } from '../cases/date-labels';
import { prefersReducedMotion } from '../components/motion';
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
 * 首屏固定的 4 枚 KPI 卡片组（不新增虚构卡片与演示数据）。
 * - 常态轻微扇形叠放，全部数字/标签/风险提示保持完整可读；
 * - 鼠标移入或键盘焦点进入卡片区时展开成整行；指针移动最多倾斜约 5°（rAF 合并，直接写 CSS 变量，不触发 React 重渲染）；
 * - 触摸/键盘提供明确的“展开 / 收拢卡片”按钮；点击卡片仍进入原来的案件、任务或客户页面；
 * - 窄窗口与减少动效时由 CSS 直接平铺网格，不重叠、不截断，JS 亦不启用倾斜。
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

  const [manualExpanded, setManualExpanded] = useState(false);
  const [hoverExpanded, setHoverExpanded] = useState(false);
  const [focusExpanded, setFocusExpanded] = useState(false);
  const expanded = manualExpanded || hoverExpanded || focusExpanded;
  const deckRef = useRef<HTMLDivElement>(null);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const frameRef = useRef<number | undefined>(undefined);
  const pendingMoveRef = useRef<{ card: HTMLElement; x: number; y: number } | null>(null);
  const lastCardRef = useRef<HTMLElement | null>(null);

  const resetTilt = useCallback((card: HTMLElement | null | undefined) => {
    if (!card) return;
    card.style.setProperty('--kpi-tilt-x', '0deg');
    card.style.setProperty('--kpi-tilt-y', '0deg');
    card.style.setProperty('--kpi-shine-x', '50%');
    card.style.setProperty('--kpi-shine-y', '50%');
    card.style.setProperty('--kpi-shade-x', '50%');
    delete card.dataset.tilting;
  }, []);

  const resetAllTilt = useCallback(() => {
    const deck = deckRef.current;
    if (!deck) return;
    deck.querySelectorAll<HTMLElement>('.kpi-tile').forEach((card) => resetTilt(card));
    lastCardRef.current = null;
  }, [resetTilt]);

  useEffect(() => {
    if (expanded) return;
    pendingMoveRef.current = null;
    if (frameRef.current !== undefined) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = undefined;
    }
    resetAllTilt();
  }, [expanded, resetAllTilt]);

  useEffect(() => () => {
    if (frameRef.current !== undefined) window.cancelAnimationFrame(frameRef.current);
  }, []);

  const tiltAllowed = (): boolean => {
    if (prefersReducedMotion()) return false;
    if (typeof window !== 'undefined' && window.innerWidth <= 1080) return false;
    return true;
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch' || !expandedRef.current || !tiltAllowed()) return;
    const card = (event.target as Element | null)?.closest?.('.kpi-tile') as HTMLElement | null;
    if (!card) return;
    if (lastCardRef.current && lastCardRef.current !== card) resetTilt(lastCardRef.current);
    lastCardRef.current = card;
    pendingMoveRef.current = { card, x: event.clientX, y: event.clientY };
    if (frameRef.current !== undefined) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = undefined;
      const pending = pendingMoveRef.current;
      pendingMoveRef.current = null;
      if (!pending || !pending.card.isConnected) return;
      const rect = pending.card.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const clamp = (value: number) => Math.max(-0.5, Math.min(0.5, value));
      const dx = clamp((pending.x - rect.left) / rect.width - 0.5);
      const dy = clamp((pending.y - rect.top) / rect.height - 0.5);
      const token = typeof window !== 'undefined' ? window.getComputedStyle(pending.card).getPropertyValue('--kpi-tilt-max').trim() : '';
      const maxTilt = Number.parseFloat(token) || 5;
      pending.card.style.setProperty('--kpi-tilt-x', `${(-dy * 2 * maxTilt).toFixed(2)}deg`);
      pending.card.style.setProperty('--kpi-tilt-y', `${(dx * 2 * maxTilt).toFixed(2)}deg`);
      pending.card.style.setProperty('--kpi-shine-x', `${((dx + 0.5) * 100).toFixed(1)}%`);
      pending.card.style.setProperty('--kpi-shine-y', `${((dy + 0.5) * 100).toFixed(1)}%`);
      pending.card.style.setProperty('--kpi-shade-x', `${((0.5 - dx) * 100).toFixed(1)}%`);
      pending.card.dataset.tilting = 'true';
    });
  };

  const handlePointerLeave = () => {
    setHoverExpanded(false);
    pendingMoveRef.current = null;
    if (frameRef.current !== undefined) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = undefined;
    }
    resetAllTilt();
  };

  const handleFocus = (event: ReactFocusEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    if (target?.closest?.('.kpi-tile')) setFocusExpanded(true);
  };

  const handleBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Element | null;
    if (!next || !deckRef.current?.contains(next) || !next.closest?.('.kpi-tile')) setFocusExpanded(false);
  };

  const cards: Array<{ key: string; className: string; onClick(): void; content: ReactElement }> = [
    {
      key: 'cases',
      className: 'kpi-tile',
      onClick: handlers.onBrowse,
      content: <>
        <span className="kpi-label"><BriefcaseBusiness size={14} aria-hidden="true" /> 在办案件</span>
        <span className="kpi-value">{dashboard?.currentCaseCount ?? 0}</span>
        <span className="kpi-sub">进行中 {dashboard?.inProgressCaseCount ?? 0} 件</span>
      </>
    },
    {
      key: 'today',
      className: todayCount > 0 ? 'kpi-tile hot' : overdue > 0 ? 'kpi-tile alert' : 'kpi-tile',
      onClick: openTasks,
      content: <>
        <span className="kpi-label"><Clock size={14} aria-hidden="true" /> 今日期限{overdue > 0 && <em className="kpi-flag">逾期 {overdue}</em>}</span>
        <span className="kpi-value">{todayCount}</span>
        <span className="kpi-sub">{todayCount > 0 ? '最早 ' + (earliest?.dueDate ?? '') : '今日暂无到期期限'}</span>
      </>
    },
    {
      key: 'upcoming',
      className: 'kpi-tile',
      onClick: openTasks,
      content: <>
        <span className="kpi-label"><Target size={14} aria-hidden="true" /> 7 天内到期</span>
        <span className="kpi-value">{upcoming}</span>
        <span className="kpi-sub">{upcoming > 0 ? '最近 ' + (nextDue?.dueDate ?? '') : '近七天无到期事项'}</span>
      </>
    },
    {
      key: 'clients',
      className: 'kpi-tile',
      onClick: handlers.onBrowseClients,
      content: <>
        <span className="kpi-label"><Users size={14} aria-hidden="true" /> 客户总数</span>
        <span className="kpi-value">{clients?.totalClientCount ?? 0}</span>
        <span className="kpi-sub">{recentClientCount > 0 ? '近期更新 ' + recentClientCount + ' 位' : '暂无近期更新'}</span>
      </>
    }
  ];

  return <div className="kpi-deck" data-expanded={expanded ? 'true' : 'false'}>
    <div className="kpi-deck-header">
      <span className="kpi-deck-caption">关键指标</span>
      <button
        type="button"
        className="text-button kpi-deck-toggle"
        aria-expanded={expanded}
        aria-controls="home-kpi-cards"
        onClick={() => setManualExpanded((value) => !value)}
      >{expanded ? '收拢卡片' : '展开卡片'}</button>
    </div>
    <div
      id="home-kpi-cards"
      className="kpi-row"
      ref={deckRef}
      data-expanded={expanded ? 'true' : 'false'}
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHoverExpanded(true); }}
      onPointerLeave={handlePointerLeave}
      onPointerMove={handlePointerMove}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {cards.map((card, index) => <button
        key={card.key}
        type="button"
        className={card.className}
        data-kpi-index={index + 1}
        onClick={card.onClick}
      >{card.content}</button>)}
    </div>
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