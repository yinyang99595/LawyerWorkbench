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

export function CaseDashboardView({ recent, create, openVisit, onResumeVisit, openSchedule, onCreate, onOpen, onBrowse, onBrowseClients, onOpenClient, onOpenCaseTarget, onOpenTasks }: CaseDashboardProps): ReactElement {
  const [data, setData] = useState<HomeData>();
  const [prefs, setPrefs] = useState<UiPreferences>(defaultUiPreferences());
  const [error, setError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [layoutError, setLayoutError] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [undo, setUndo] = useState<UndoEntry>();
  const [undoError, setUndoError] = useState<string>();
  const [busyTask, setBusyTask] = useState<string>();
  const homeSkeleton = useDelayedLoading(!data?.dashboard && !error);
  const version = useRef(0);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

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

  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current); }, []);

  const completeTask = useCallback((task: CaseDashboard['deadlines'][number]) => {
    if (busyTask) return;
    setBusyTask(task.id); setUndoError(undefined); setActionError(undefined);
    if (undoTimer.current) clearTimeout(undoTimer.current);
    void (async () => {
      try {
        await window.lawyerWorkbench.tasks.setStatus(task.id, '已完成');
        version.current++;
        setData(current => current?.dashboard ? { ...current, dashboard: { ...current.dashboard, deadlines: current.dashboard.deadlines.filter(item => item.id !== task.id) } } : current);
        setUndo({ id: task.id, title: task.title });
        undoTimer.current = setTimeout(() => { setUndo(undefined); setUndoError(undefined); }, 6000);
      } catch {
        setActionError('任务完成失败，已保留待办，请稍后重试。');
      } finally {
        setBusyTask(undefined);
      }
    })();
  }, [busyTask]);

  const undoComplete = useCallback(() => {
    if (!undo || busyTask) return;
    setBusyTask(undo.id); setUndoError(undefined);
    void (async () => {
      try {
        await window.lawyerWorkbench.tasks.setStatus(undo.id, '待处理');
        setUndo(undefined); setUndoError(undefined);
        if (undoTimer.current) clearTimeout(undoTimer.current);
        await loadDashboard();
      } catch {
        setUndoError('撤销失败，任务保持已完成，请重试。');
      } finally {
        setBusyTask(undefined);
      }
    })();
  }, [undo, busyTask, loadDashboard]);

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
    onOpenTasks
  };

  const renderModule = (id: HomeModuleId): ReactElement => {
    switch (id) {
      case 'timeline': return <TimelineModule data={data ?? {}} handlers={handlers} busyTask={busyTask} />;
      case 'deadlines': return <DeadlinesModule data={data ?? {}} handlers={handlers} busyTask={busyTask} />;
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

  return <section className="dashboard-page">
    <div className="page-heading">
      <div className="page-heading-main">
        <div><p className="eyebrow">案件工作台</p><h1>工作台</h1></div>
        {undo && <div className="undo-toast" role="status">
          <span className="undo-toast-progress" aria-hidden="true" />
          <span>已完成「{undo.title}」</span>
          <button type="button" className="text-button" disabled={Boolean(busyTask)} onClick={undoComplete}><Undo2 size={15} aria-hidden="true" /> 撤销</button>
          {undoError && <span className="undo-error" role="alert">{undoError}</span>}
        </div>}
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