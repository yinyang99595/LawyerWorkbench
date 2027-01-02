import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Undo2 } from 'lucide-react';
import type { CaseDashboard, CaseRecord } from '../../shared/cases';
import type { ClientDashboard } from '../../shared/clients';
import type { DocumentRecord } from '../../shared/documents';
import { defaultHomeLayout, defaultUiPreferences, type HomeModuleId, type HomeModuleSetting, type UiPreferences } from '../../shared/ui-preferences';
import type { QuickAction, Visit } from '../components/quick-actions';
import type { CaseDetailTab } from '../cases/case-detail';
import { HomeLayout } from './home-layout';
import { DeadlinesModule, HearingsModule, HomeKpiTiles, QuickActionsModule, RecentCasesModule, RecentClientsModule, RecentDocumentsModule, RecentMaterialsModule, RecentVisitsModule, StatsModule, TimelineModule, type DashboardVisit, type EvidenceDashboardData, type HomeData, type HomeHandlers } from './home-modules';
import { resolveVisitResume } from './visit-resume';
import { SkeletonList, useDelayedLoading } from '../components/skeleton';
import { prefersReducedMotion } from '../components/motion';
import { LiquidMetalTitle } from '../components/liquid-metal-title';

interface CaseDashboardProps {
  recent?: Visit[];
  create?: (action: QuickAction) => void;
  openVisit?: (visit: Visit) => void;
  /** 续办入口：打开案件并回到上次的页签与记录；返回 false 时入口保留可重试。 */
  onResumeVisit?: (visit: Visit) => Promise<boolean>;
  openSchedule?: (id: string, startAt?: string) => void;
  onCreate(): void;
  onOpen(record: CaseRecord): void;
  onBrowse(): void;
  onBrowseClients(): void;
  onOpenClient(id: string): void;
  onOpenCaseTarget(caseId: string, tab: CaseDetailTab, targetId?: string): void;
  onOpenTasks?(): void;
}

interface UndoEntry { id: string; title: string; }
interface FocusOrigin { focused: boolean; moduleId?: string; }
type PendingFocus = { kind: 'task'; moduleId: string; taskId: string } | { kind: 'module'; moduleId: string };

const UNDO_WINDOW_MS = 6000;
const UNDO_MAX_ENTRIES = 5;
const UNDO_TICK_MS = 100;

export function CaseDashboardView({ recent, create, openVisit, onResumeVisit, openSchedule, onCreate, onOpen, onBrowse, onBrowseClients, onOpenClient, onOpenCaseTarget, onOpenTasks }: CaseDashboardProps): ReactElement {
  const [data, setData] = useState<HomeData>();
  const [prefs, setPrefs] = useState<UiPreferences>(defaultUiPreferences());
  const [error, setError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [layoutError, setLayoutError] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [undoQueue, setUndoQueue] = useState<UndoEntry[]>([]);
  const [undoError, setUndoError] = useState<string>();
  const [undoNotice, setUndoNotice] = useState<string>();
  const [undoAnnouncement, setUndoAnnouncement] = useState('');
  const [undoBusyId, setUndoBusyId] = useState<string>();
  const [undoPaused, setUndoPaused] = useState(false);
  const [undoRemainingSeconds, setUndoRemainingSeconds] = useState(Math.ceil(UNDO_WINDOW_MS / 1000));
  const [undoProgressScale, setUndoProgressScale] = useState(1);
  const [busyTaskIds, setBusyTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  const [leavingTasks, setLeavingTasks] = useState<ReadonlySet<string>>(() => new Set());
  const leaveTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const homeSkeleton = useDelayedLoading(!data?.dashboard && !error);
  const version = useRef(0);

  const undoQueueRef = useRef<UndoEntry[]>([]);
  const undoRemainingRef = useRef(UNDO_WINDOW_MS);
  const undoLastTickRef = useRef(0);
  const undoPauseRef = useRef({ hover: false, focus: false, hidden: false });
  const undoTickerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const undoBusyRef = useRef<string | undefined>(undefined);
  const busyTaskRef = useRef<Set<string>>(new Set());
  const focusOriginRef = useRef<Map<string, FocusOrigin>>(new Map());
  const pendingFocusRef = useRef<PendingFocus | null>(null);
  const tickUndoRef = useRef<() => void>(() => undefined);

  const loadDashboard = useCallback(async () => {
    const api = window.lawyerWorkbench;
    const id = ++version.current;
    const [caseData, clientData, evidenceData, documents, storedPrefs] = await Promise.all([
      api.cases.getDashboard(),
      api.clients.getDashboard().catch(() => undefined),
      api.dashboard.get().catch(() => undefined),
      api.documents?.list?.({ query: '', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 6, offset: 0 }).then(result => result.items).catch(() => [] as DocumentRecord[]),
      api.uiPrefs?.get?.().catch(() => undefined)
    ]);
    if (id !== version.current) return;
    setData(current => ({ ...current, dashboard: caseData, clientDashboard: clientData as ClientDashboard | undefined, evidenceDashboard: evidenceData as EvidenceDashboardData | undefined, recentDocuments: documents }));
    if (storedPrefs) setPrefs(storedPrefs);
  }, []);

  useEffect(() => {
    if (!window.lawyerWorkbench) { setError('当前页面未连接桌面端案件服务。'); return; }
    void loadDashboard().catch(() => setError('工作台数据加载失败，请稍后重试。'));
    let timer: ReturnType<typeof setTimeout>;
    const scheduleMidnight = () => {
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(() => { void loadDashboard().catch(() => undefined); scheduleMidnight(); }, midnight.getTime() - now.getTime() + 50);
    };
    scheduleMidnight();
    const onFocus = () => { void loadDashboard().catch(() => undefined); };
    window.addEventListener('focus', onFocus);
    return () => { clearTimeout(timer); window.removeEventListener('focus', onFocus); };
  }, [loadDashboard]);

  useEffect(() => {
    let active = true;
    const api = window.lawyerWorkbench;
    void Promise.all((recent ?? []).map(async visit => {
      try {
        const record = await (visit.type === '案件' ? api.cases : api.clients).get(visit.id);
        if (!record || record.deletedAt) return null;
        const base = { ...visit, name: 'caseName' in record ? record.caseName : record.name };
        if (visit.type !== '案件') return base as DashboardVisit;
        const resume = await resolveVisitResume(visit.id, prefs.caseMemory[visit.id]);
        return { ...base, resume: resume ?? undefined } as DashboardVisit;
      } catch { return null; }
    })).then(rows => {
      if (!active) return;
      const named = rows.filter((row): row is DashboardVisit => row !== null);
      setData(current => ({ ...current, visits: named }));
    })
      .catch(() => { if (active) setData(current => ({ ...current, visits: [] })); });
    return () => { active = false; };
  }, [recent, prefs.caseMemory]);

  const clearUndoTicker = useCallback(() => {
    if (undoTickerRef.current !== undefined) {
      clearInterval(undoTickerRef.current);
      undoTickerRef.current = undefined;
    }
  }, []);

  useEffect(() => () => {
    if (undoTickerRef.current !== undefined) clearInterval(undoTickerRef.current);
    undoTickerRef.current = undefined;
    for (const timer of leaveTimers.current.values()) clearTimeout(timer);
    leaveTimers.current.clear();
  }, []);

  const updateUndoVisuals = useCallback(() => {
    const remaining = Math.max(0, undoRemainingRef.current);
    setUndoProgressScale(Math.max(0, Math.min(1, remaining / UNDO_WINDOW_MS)));
    setUndoRemainingSeconds(Math.max(0, Math.ceil(remaining / 1000)));
  }, []);

  const expireUndo = useCallback(() => {
    undoQueueRef.current = [];
    setUndoQueue([]);
    undoRemainingRef.current = 0;
    clearUndoTicker();
    setUndoProgressScale(0);
    setUndoRemainingSeconds(0);
    setUndoPaused(false);
    undoPauseRef.current = { hover: false, focus: false, hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden' };
    setUndoError(undefined);
    setUndoNotice(undefined);
    undoBusyRef.current = undefined;
    setUndoBusyId(undefined);
    setUndoAnnouncement('撤销时限已到，已完成任务不再保留撤销入口。');
  }, [clearUndoTicker]);

  const tickUndo = useCallback(() => {
    if (!undoQueueRef.current.length) return;
    const now = Date.now();
    if (undoBusyRef.current) {
      undoLastTickRef.current = now;
      return;
    }
    const pause = undoPauseRef.current;
    const paused = pause.hover || pause.focus || pause.hidden;
    if (!paused) {
      const elapsed = Math.max(0, now - undoLastTickRef.current);
      undoRemainingRef.current = Math.max(0, undoRemainingRef.current - elapsed);
    }
    undoLastTickRef.current = now;
    if (undoRemainingRef.current <= 0 && !paused) {
      expireUndo();
      return;
    }
    updateUndoVisuals();
  }, [expireUndo, updateUndoVisuals]);
  tickUndoRef.current = tickUndo;

  const syncUndoPause = useCallback((key: 'hover' | 'focus' | 'hidden', value: boolean) => {
    const current = undoPauseRef.current;
    if (current[key] === value) return;
    const wasPaused = current.hover || current.focus || current.hidden;
    const now = Date.now();
    if (!wasPaused && undoQueueRef.current.length) {
      undoRemainingRef.current = Math.max(0, undoRemainingRef.current - (now - undoLastTickRef.current));
    }
    undoLastTickRef.current = now;
    current[key] = value;
    const paused = current.hover || current.focus || current.hidden;
    setUndoPaused(paused);
    if (!paused) undoLastTickRef.current = now;
    if (undoQueueRef.current.length && undoRemainingRef.current <= 0 && !paused) {
      expireUndo();
      return;
    }
    if (undoQueueRef.current.length) updateUndoVisuals();
  }, [expireUndo, updateUndoVisuals]);

  useEffect(() => {
    const updateVisibility = () => syncUndoPause('hidden', document.visibilityState === 'hidden');
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, [syncUndoPause]);

  const removeTaskFromDashboard = useCallback((taskId: string) => {
    version.current++;
    setData(current => current?.dashboard ? { ...current, dashboard: { ...current.dashboard, deadlines: current.dashboard.deadlines.filter(item => item.id !== taskId) } } : current);
  }, []);

  const captureFocusTarget = useCallback((taskId: string): PendingFocus | null => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-task-id]'));
    if (rows.length === 0) return null;
    const active = document.activeElement;
    const origin = focusOriginRef.current.get(taskId);
    const activeRow = rows.find((row) => Boolean(active && row.contains(active))) ?? null;
    const focusInside = Boolean(activeRow && activeRow.dataset.taskId === taskId);
    const lostFromOrigin = Boolean(origin?.focused && (!active || active === document.body));
    if (!focusInside && !lostFromOrigin) return null;
    const row = activeRow ?? rows.find((item) => item.dataset.taskId === taskId && (!origin?.moduleId || item.closest<HTMLElement>('[data-module]')?.dataset.module === origin.moduleId)) ?? rows.find((item) => item.dataset.taskId === taskId);
    if (!row) return null;
    const moduleElement = row.closest<HTMLElement>('[data-module]');
    const moduleId = moduleElement?.dataset.module;
    if (!moduleElement || !moduleId) return null;
    const moduleRows = Array.from(moduleElement.querySelectorAll<HTMLElement>('[data-task-id]'));
    const isValid = (item: HTMLElement) => item !== row && item.dataset.leaving !== 'true' && item.dataset.taskId !== taskId;
    const index = moduleRows.indexOf(row);
    const next = moduleRows.slice(index + 1).find(isValid) ?? moduleRows.slice(0, index).reverse().find(isValid);
    if (next?.dataset.taskId) return { kind: 'task', moduleId, taskId: next.dataset.taskId };
    return { kind: 'module', moduleId };
  }, []);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    const scopes = Array.from(document.querySelectorAll<HTMLElement>('[data-module]'));
    const scope = scopes.find((element) => element.dataset.module === target.moduleId);
    if (!scope) { pendingFocusRef.current = null; return; }
    if (target.kind === 'module') {
      pendingFocusRef.current = null;
      scope.focus();
      return;
    }
    const rows = Array.from(scope.querySelectorAll<HTMLElement>('[data-task-id]'));
    const row = rows.find((element) => element.dataset.taskId === target.taskId && element.dataset.leaving !== 'true');
    const checkbox = row?.querySelector<HTMLInputElement>('[data-task-checkbox]');
    pendingFocusRef.current = null;
    checkbox?.focus();
  }, [data]);

  const finishTaskLeave = useCallback((taskId: string) => {
    const timer = leaveTimers.current.get(taskId);
    if (timer) { clearTimeout(timer); leaveTimers.current.delete(taskId); }
    const target = captureFocusTarget(taskId);
    focusOriginRef.current.delete(taskId);
    if (target) pendingFocusRef.current = target;
    removeTaskFromDashboard(taskId);
    setLeavingTasks(current => {
      if (!current.has(taskId)) return current;
      const next = new Set(current);
      next.delete(taskId);
      return next;
    });
  }, [captureFocusTarget, removeTaskFromDashboard]);

  const markTaskBusy = useCallback((taskId: string, busy: boolean) => {
    if (busy) busyTaskRef.current.add(taskId);
    else busyTaskRef.current.delete(taskId);
    setBusyTaskIds(new Set(busyTaskRef.current));
  }, []);

  const pushUndo = useCallback((task: UndoEntry) => {
    let next = [...undoQueueRef.current.filter((entry) => entry.id !== task.id), { id: task.id, title: task.title }];
    let overflow = false;
    if (next.length > UNDO_MAX_ENTRIES) {
      next = next.slice(next.length - UNDO_MAX_ENTRIES);
      overflow = true;
    }
    undoQueueRef.current = next;
    setUndoQueue(next);
    setUndoError(undefined);
    setUndoNotice(overflow ? `仅保留最近 ${UNDO_MAX_ENTRIES} 条撤销记录，较早的入口已移出。` : undefined);
    undoRemainingRef.current = UNDO_WINDOW_MS;
    undoLastTickRef.current = Date.now();
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    undoPauseRef.current = { hover: false, focus: false, hidden };
    setUndoPaused(hidden);
    setUndoProgressScale(1);
    setUndoRemainingSeconds(Math.ceil(UNDO_WINDOW_MS / 1000));
    if (undoTickerRef.current === undefined) undoTickerRef.current = setInterval(() => tickUndoRef.current(), UNDO_TICK_MS);
    setUndoAnnouncement(`任务「${task.title}」已完成${next.length > 1 ? `，还有 ${next.length - 1} 条待撤销` : ''}。`);
  }, []);

  const completeTask = useCallback((task: CaseDashboard['deadlines'][number], origin?: HTMLElement) => {
    if (busyTaskRef.current.has(task.id)) return;
    const active = document.activeElement;
    focusOriginRef.current.set(task.id, {
      focused: Boolean(origin && active && (active === origin || origin.contains(active))),
      moduleId: origin?.closest<HTMLElement>('[data-module]')?.dataset.module
    });
    markTaskBusy(task.id, true);
    setUndoError(undefined);
    setActionError(undefined);
    void (async () => {
      try {
        await window.lawyerWorkbench.tasks.setStatus(task.id, '已完成');
        if (prefersReducedMotion()) {
          const target = captureFocusTarget(task.id);
          focusOriginRef.current.delete(task.id);
          if (target) pendingFocusRef.current = target;
          removeTaskFromDashboard(task.id);
        } else {
          setLeavingTasks(current => new Set(current).add(task.id));
          // 兜底：略长于 --dur-task-leave，仅在 animationend 未触发（如动画被禁用/测试环境）时清理行。
          const existing = leaveTimers.current.get(task.id);
          if (existing) clearTimeout(existing);
          leaveTimers.current.set(task.id, setTimeout(() => finishTaskLeave(task.id), 320));
        }
        pushUndo({ id: task.id, title: task.title });
      } catch {
        focusOriginRef.current.delete(task.id);
        setActionError('任务完成失败，已保留待办，请稍后重试。');
      } finally {
        markTaskBusy(task.id, false);
      }
    })();
  }, [captureFocusTarget, finishTaskLeave, markTaskBusy, pushUndo, removeTaskFromDashboard]);

  const undoComplete = useCallback(() => {
    const entry = undoQueueRef.current[undoQueueRef.current.length - 1];
    if (!entry || undoBusyRef.current) return;
    undoBusyRef.current = entry.id;
    setUndoBusyId(entry.id);
    setUndoError(undefined);
    void (async () => {
      try {
        await window.lawyerWorkbench.tasks.setStatus(entry.id, '待处理');
        const next = undoQueueRef.current.filter((item) => item.id !== entry.id);
        undoQueueRef.current = next;
        setUndoQueue(next);
        focusOriginRef.current.delete(entry.id);
        // 如果退场动画尚未结束，先取消退场，避免撤销时“先消失再出现”。
        const leaveTimer = leaveTimers.current.get(entry.id);
        if (leaveTimer) { clearTimeout(leaveTimer); leaveTimers.current.delete(entry.id); }
        setLeavingTasks(current => {
          if (!current.has(entry.id)) return current;
          const nextLeaving = new Set(current);
          nextLeaving.delete(entry.id);
          return nextLeaving;
        });
        if (next.length === 0) {
          clearUndoTicker();
          undoRemainingRef.current = 0;
          setUndoProgressScale(0);
          setUndoRemainingSeconds(0);
          setUndoPaused(false);
          undoPauseRef.current = { hover: false, focus: false, hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden' };
          setUndoNotice(undefined);
        } else {
          updateUndoVisuals();
        }
        setUndoAnnouncement(`已撤销「${entry.title}」，任务已恢复为待处理。`);
        await loadDashboard();
      } catch {
        setUndoError('撤销失败，任务保持已完成，请重试。');
        setUndoAnnouncement('撤销失败，任务保持已完成，请重试。');
      } finally {
        undoBusyRef.current = undefined;
        setUndoBusyId(undefined);
      }
    })();
  }, [clearUndoTicker, loadDashboard, updateUndoVisuals]);

  const persistHome = useCallback((home: HomeModuleSetting[]) => {
    const previous = prefs.home;
    setPrefs(current => ({ ...current, home }));
    setLayoutError(undefined);
    void window.lawyerWorkbench.uiPrefs?.update?.({ home }).then(next => setPrefs(next)).catch(() => {
      setPrefs(current => ({ ...current, home: previous }));
      setLayoutError('首页布局未保存，已恢复原布局。请检查工作区写入权限。');
    });
  }, [prefs.home]);

  const moveModule = useCallback((id: HomeModuleId, direction: -1 | 1) => {
    const index = prefs.home.findIndex(module => module.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= prefs.home.length) return;
    const home = [...prefs.home];
    [home[index], home[target]] = [home[target], home[index]];
    persistHome(home);
  }, [persistHome, prefs.home]);

  const resizeModule = useCallback((id: HomeModuleId) => {
    persistHome(prefs.home.map(module => module.id === id ? { ...module, size: module.size === 'wide' ? 'normal' : 'wide' } : module));
  }, [persistHome, prefs.home]);

  const hideModule = useCallback((id: HomeModuleId) => {
    persistHome(prefs.home.map(module => module.id === id ? { ...module, visible: false } : module));
  }, [persistHome, prefs.home]);

  const showModule = useCallback((id: HomeModuleId) => {
    persistHome(prefs.home.map(module => module.id === id ? { ...module, visible: true } : module));
  }, [persistHome, prefs.home]);

  const resetLayout = useCallback(() => {
    if (!window.confirm('恢复默认布局将重置首页模块的顺序、大小与显隐。业务数据不受影响。是否继续？')) return;
    persistHome(defaultHomeLayout());
  }, [persistHome]);

  const handlers: HomeHandlers = {
    create: (action: QuickAction) => create?.(action),
    openVisit: (visit: Visit) => openVisit?.(visit),
    resumeVisit: async (visit: DashboardVisit) => (onResumeVisit ? onResumeVisit(visit) : (openVisit?.(visit), true)),
    openSchedule: (id: string, startAt?: string) => openSchedule?.(id, startAt),
    onOpen,
    onBrowse,
    onBrowseClients,
    onOpenClient,
    openCaseTarget: onOpenCaseTarget,
    completeTask,
    leavingTaskIds: leavingTasks,
    finishTaskLeave,
    onOpenTasks
  };

  const renderModule = (id: HomeModuleId): ReactElement => {
    switch (id) {
      case 'timeline': return <TimelineModule data={data ?? {}} handlers={handlers} busyTaskIds={busyTaskIds} />;
      case 'deadlines': return <DeadlinesModule data={data ?? {}} handlers={handlers} busyTaskIds={busyTaskIds} />;
      case 'recent-visits': return <RecentVisitsModule data={data ?? {}} handlers={handlers} />;
      case 'recent-cases': return <RecentCasesModule data={data ?? {}} handlers={handlers} />;
      case 'recent-documents': return <RecentDocumentsModule data={data ?? {}} handlers={handlers} />;
      case 'hearings': return <HearingsModule data={data ?? {}} handlers={handlers} />;
      case 'quick-actions': return <QuickActionsModule data={{}} handlers={handlers} />;
      case 'stats': return <StatsModule data={data ?? {}} handlers={handlers} />;
      case 'recent-materials': return <RecentMaterialsModule data={data ?? {}} handlers={handlers} />;
      case 'recent-clients': return <RecentClientsModule data={data ?? {}} handlers={handlers} />;
      default: return <p className="subtle-empty">未知模块。</p>;
    }
  };

  const latestUndo = undoQueue[undoQueue.length - 1];
  return <section className="dashboard-page">
    <div className="page-heading">
      <div className="page-heading-main">
        <div><p className="eyebrow">案件工作台</p><h1><LiquidMetalTitle text="工作台" variant="page" /></h1></div>
        {latestUndo && <div
          className="undo-toast"
          onMouseOver={() => syncUndoPause('hover', true)}
          onMouseOut={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) syncUndoPause('hover', false); }}
          onFocus={() => syncUndoPause('focus', true)}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) syncUndoPause('focus', false); }}
        >
          <span className="undo-toast-progress" aria-hidden="true" style={{ transform: `scaleX(${undoProgressScale})` }} />
          <span className="undo-toast-message">已完成「{latestUndo.title}」{undoQueue.length > 1 ? `，还有 ${undoQueue.length - 1} 条待撤销` : ''}</span>
          <span className="undo-toast-remaining" aria-hidden="true">{undoPaused ? `已暂停 · 剩余 ${undoRemainingSeconds} 秒` : `剩余 ${undoRemainingSeconds} 秒`}</span>
          <button type="button" className="text-button" disabled={Boolean(undoBusyId)} onClick={undoComplete}><Undo2 size={15} aria-hidden="true" /> 撤销</button>
          {undoError && <span className="undo-toast-error">{undoError}</span>}
          {undoNotice && <span className="undo-toast-notice">{undoNotice}</span>}
        </div>}
        <p className="sr-only" role="status">{undoAnnouncement}</p>
      </div>
      <button className="primary-button" onClick={onCreate}><Plus size={17} /> 新建案件</button>
    </div>
    {error ? <p className="form-error" role="alert">{error}</p> : !data?.dashboard ? (homeSkeleton ? <SkeletonList rows={6} variant="plain" /> : <p className="table-message">正在加载工作台...</p>) : <>
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
      <HomeKpiTiles data={data ?? {}} handlers={handlers} />
      <HomeLayout modules={prefs.home} editing={editing} saveError={layoutError}
        onToggleEdit={() => setEditing(value => !value)}
        onMove={moveModule} onResize={resizeModule} onHide={hideModule} onShow={showModule} onReset={resetLayout}>
        {renderModule}
      </HomeLayout>
    </>}
  </section>;
}
