import { ReadingDialog } from './components/reading-dialog';
import { APPLICATION_VERSION } from '../shared/application-identity';
import { QuickMenu } from './components/quick-menu';
import { ThemeToggle } from './components/theme-toggle';
import { ThemeProvider } from './theme/theme-controller';
import { QuickForm, type EntryType } from './components/quick-form';
import { useShortcuts } from './components/use-shortcuts';
import type { QuickAction, Visit } from './components/quick-actions';
import { PageState, usePageScroll } from './components/page-state';
import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useEffect, useRef, useState } from 'react';
import { BriefcaseBusiness, CalendarDays, FileText, FolderArchive, LayoutDashboard, Search, Settings, ShieldCheck, Users } from 'lucide-react';
import type { CaseInput, CaseRecord } from '../shared/cases';
import type { ClientInput, ClientRecord } from '../shared/clients';
import type { StartupState } from '../shared/contracts';
import { type CaseDetailTab } from './cases/case-detail';
import { CaseForm } from './cases/case-form';
import { CaseWorkspace } from './cases/case-workspace';
import { ClientDetail } from './clients/client-detail';
import { ClientForm } from './clients/client-form';
import { ClientList } from './clients/client-list';
import { ErrorBoundary } from './components/ErrorBoundary';
import { UnsavedChangesProvider, useUnsavedChangesNavigation, useUnsavedChangesStatus } from './components/unsaved-changes-guard';
import { CaseDashboardView } from './dashboard/case-dashboard';
import { GlobalSearchResults } from './search/global-search-results';
import { DocumentWorkspace } from './documents/document-workspace';
import { EvidenceWorkspace } from './evidence/evidence-workspace';
import { SettingsPage } from './settings/settings-page';
import { TaskCalendarPage } from './tasks/task-calendar-page';

type View = 'quick' | 'dashboard' | 'cases' | 'new-case' | 'edit-case' | 'clients' | 'new-client' | 'client-detail' | 'edit-client' | 'documents' | 'evidence' | 'tasks' | 'settings' | 'search';

const navigationItems = [
  { label: '工作台', icon: LayoutDashboard, view: 'dashboard' as const },
  { label: '案件', icon: BriefcaseBusiness, view: 'cases' as const },
  { label: '客户', icon: Users, view: 'clients' as const },
  { label: '文书', icon: FileText, view: 'documents' as const },
  { label: '证据', icon: FolderArchive, view: 'evidence' as const },
  { label: '任务与日历', icon: CalendarDays, view: 'tasks' as const }
];

export function App(): ReactElement {
  return <ThemeProvider><UnsavedChangesProvider><AppContent /></UnsavedChangesProvider></ThemeProvider>;
}

function AppContent(): ReactElement {
  const [startupState, setStartupState] = useState<StartupState>();
  const [startupError, setStartupError] = useState<string>();
  const [view, setView] = useState<View>('dashboard');
  const [selectedCase, setSelectedCase] = useState<CaseRecord>();
  const [selectedClient, setSelectedClient] = useState<ClientRecord>();
  const [caseSearch, setCaseSearch] = useState('');
  const [caseDetailTab, setCaseDetailTab] = useState<CaseDetailTab>('overview');
  const [page, setPage] = useState(() => new Map<string, unknown>());
  const [target, setTarget] = useState<string>();
  const [resultQuery, setResultQuery] = useState('');
  const composing = useRef(false);
  const [saved, setSaved] = useState(0);
  const notifySave = () => setSaved(value => value + 1);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(0), 1800);
    return () => clearTimeout(timer);
  }, [saved]);
  const [reading, setReading] = useState<'greeting' | 'notice'>();
  const [askUpdates, setAskUpdates] = useState(false);
  const [updatingChoice, setUpdatingChoice] = useState(false);
  const chooseChecks = async (enabled: boolean) => {
    setUpdatingChoice(true);
    try {
      await window.lawyerWorkbench.settings.setChecks(enabled);
      setAskUpdates(false);
    } catch { setStartupError('未能保存更新偏好，请在设置中重试。'); }
    finally { setUpdatingChoice(false); }
  };
  const [available, setAvailable] = useState('');
  useEffect(() => {
    if (!startupState) return;
    void window.lawyerWorkbench.settings.checkUpdates?.(true).then(result => {
      if (result?.available) setAvailable(result.version);
    }).catch(() => setAvailable(''));
  }, [startupState]);
  const [unread, setUnread] = useState(false);
  const [offerGreeting, setOfferGreeting] = useState(false);
  useEffect(() => {
    if (startupState && !startupError && view === 'dashboard' && offerGreeting && !reading &&
        !document.querySelector('[role="dialog"],[role="alertdialog"]')) {
      setOfferGreeting(false);
      setReading('greeting');
    }
  }, [startupState, startupError, view, offerGreeting, reading]);
  const [recent, setRecent] = useState<Visit[]>([]);
  const [railRefresh, setRailRefresh] = useState(0);
  useEffect(() => {
    const id = view === 'cases' ? selectedCase?.id : view === 'client-detail' ? selectedClient?.id : undefined;
    if (!id) return;
    const type = view === 'cases' ? '案件' : '客户';
    if (!(view === 'cases' ? selectedCase : selectedClient)?.deletedAt) {
      void window.lawyerWorkbench.settings.visit?.({ id, type }).catch(() => setStartupError('最近访问记录未保存，请检查工作区写入权限。'));
    }
    setRecent(rows => [{ id, type } as Visit, ...rows.filter(row => row.id !== id || row.type !== type)].slice(0, 6));
  }, [view, selectedCase, selectedClient]);
  const frame = { page, view, selectedCase, selectedClient, caseDetailTab, target, resultQuery };
  const history = useRef<Array<typeof frame>>([]);
  usePageScroll(page);
  const enter = (next: View, id?: string, state = new Map<string, unknown>()) => {
    page.set('tableScroll', document.querySelector('.case-table-wrap')?.scrollTop ?? 0);
    page.set('scroll', (document.scrollingElement ?? document.documentElement).scrollTop);
    history.current.push(frame);
    if (history.current.length > 40) history.current.shift();
    setPage(state); setTarget(id); setView(next);
  };
  const root = (next: View) => {
    history.current = [];
    setPage(new Map()); setTarget(undefined); setView(next); setCaseSearch('');
  };
  const switchModule = (next: View) => navigate(() => {
    if (view === next) return;
    enter(next);
    setCaseSearch('');
  });
  const restorePage = () => {
    const previous = history.current.pop();
    if (!previous) { root(view === 'client-detail' ? 'clients' : 'cases'); return; }
    setPage(previous.page); setTarget(previous.target); setView(previous.view);
    setSelectedCase(previous.selectedCase); setSelectedClient(previous.selectedClient);
    setCaseDetailTab(previous.caseDetailTab); setResultQuery(previous.resultQuery);
    setCaseSearch(previous.view === 'search' ? previous.resultQuery : '');
    if (previous.view === 'cases') setRailRefresh(value => value + 1);
  };
  const back = () => navigate(restorePage);
  const openSchedule = (id: string, startAt?: string) => navigate(() => {
    const state = new Map<string, unknown>();
    if (startAt) {
      const date = new Date(startAt);
      state.set('section', 'calendar');
      state.set('month', new Date(date.getFullYear(), date.getMonth(), 1));
    }
    enter('tasks', id, state);
  });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { requestNavigation } = useUnsavedChangesNavigation();
  const { dirtyCount, savingCount } = useUnsavedChangesStatus();

  useEffect(() => {
    if (!window.lawyerWorkbench) { setStartupError('当前页面未连接桌面应用。本地工作区仅可通过已安装的桌面端访问。'); return; }
    void window.lawyerWorkbench.settings.activity?.().then(({ visits, greetingSeen, noticeRead, checkOnStart }) => {
      setAskUpdates(checkOnStart === undefined);
      setOfferGreeting(!greetingSeen);
      setUnread(noticeRead !== APPLICATION_VERSION);
      setRecent(current => [...current, ...visits.filter(item => !current.some(row => row.type === item.type && row.id === item.id))].slice(0, 6));
    }).catch(() => setStartupError('最近访问记录读取失败，请检查工作区权限。'));
    void window.lawyerWorkbench.system.getStartupState().then(setStartupState).catch(() => setStartupError('无法读取本地工作区状态。请重新启动应用；若问题持续，请检查数据目录权限。'));
  }, []);

  const navigate = (action: () => void) => requestNavigation(action);
  const openCase = (record: CaseRecord) => {
    navigate(() => {
      setSelectedCase(record);
      enter('cases');
      void (window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => {
        setCaseDetailTab(prefs.caseMemory[record.id]?.tab ?? 'overview');
      }).catch(() => setCaseDetailTab('overview')));
    });
  };
  const selectCase = (record: CaseRecord) => {
    const apply = () => {
      if (!selectedCase) {
        const state = new Map<string, unknown>();
        const request = page.get('request');
        const queryDraft = page.get('queryDraft');
        if (request) state.set('request', request);
        if (queryDraft) state.set('queryDraft', queryDraft);
        enter('cases', undefined, state);
      }
      setSelectedCase(record);
      setTarget(undefined);
      void (window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => {
        setCaseDetailTab(prefs.caseMemory[record.id]?.tab ?? 'overview');
      }).catch(() => setCaseDetailTab('overview')));
    };
    navigate(apply);
  };
  const closeActiveTab = (id: string) => {
    const clear = () => navigate(() => { setSelectedCase(undefined); setCaseDetailTab('overview'); });
    void (window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => {
      const remaining = [...prefs.caseTabs.pinned, ...prefs.caseTabs.open].filter(item => item !== id);
      const nextId = remaining[remaining.length - 1];
      if (!nextId) { clear(); return undefined; }
      return window.lawyerWorkbench.cases.get(nextId).then(record => {
        if (record && !record.deletedAt) navigate(() => { setSelectedCase(record); setCaseDetailTab('overview'); });
        else clear();
      }).catch(clear);
    }).catch(clear));
  };
  const createCase = () => { navigate(() => { enter('new-case'); setSelectedCase(undefined); }); };
  const saveCase = async (input: CaseInput, more = false) => {
    const record = selectedCase ? await window.lawyerWorkbench.cases.update({ ...input, id: selectedCase.id }) : await window.lawyerWorkbench.cases.create(input);
    notifySave();
    if (more) return;
    setSelectedCase(record); setCaseDetailTab('overview');
    setView('cases');
  };
  const openClient = (client: ClientRecord) => { navigate(() => { setSelectedClient(client); enter('client-detail'); }); };
  const createClient = () => { navigate(() => { enter('new-client'); setSelectedClient(undefined); }); };
  const saveClient = async (input: ClientInput, more = false) => { const client = selectedClient ? await window.lawyerWorkbench.clients.update({ ...input, id: selectedClient.id }) : await window.lawyerWorkbench.clients.create(input); notifySave(); if (more) return; setSelectedClient(client); setView('client-detail'); };
  const openCaseById = async (id: string, tab?: CaseDetailTab, materialId?: string): Promise<boolean> => {
    try {
      const record = await window.lawyerWorkbench.cases.get(id);
      if (!record || record.deletedAt) return false;
      let targetTab: CaseDetailTab = tab ?? 'overview';
      if (!tab) {
        try {
          const stored = await window.lawyerWorkbench.uiPrefs?.get?.();
          const memory = stored?.caseMemory[id];
          if (memory?.tab) targetTab = memory.tab;
        } catch { targetTab = 'overview'; }
      }
      navigate(() => { setSelectedCase(record); setCaseDetailTab(targetTab); enter('cases', materialId); });
      return true;
    } catch {
      return false;
    }
  };
  const quick = (kind: QuickAction) => {
    if (kind === '案件') return createCase();
    if (kind === '客户') return createClient();
    const related = view === 'cases' || view === 'edit-case'
      ? selectedCase?.id : page.get('case');
    if (view === 'quick' && target === kind) {
      document.querySelector<HTMLInputElement>('main form input')?.focus();
      return;
    }
    navigate(() => enter('quick', kind, new Map([['case', related]])));
  };
  const openVisit = (visit: Visit) => {
    if (visit.type === '案件') { void openCaseById(visit.id); return; }
    void window.lawyerWorkbench.clients.get(visit.id).then(client => {
      if (client && !client.deletedAt) openClient(client);
    }).catch(() => setStartupError('客户加载失败，请重试。'));
  };
  useShortcuts({
    search: () => {
      if (composing.current) return;
      searchInputRef.current?.focus(); searchInputRef.current?.select();
    },
    back: () => {
      if (view === 'edit-case' || view === 'edit-client') {
        navigate(() => setView(view === 'edit-case' ? 'cases' : 'client-detail'));
      } else if (history.current.length) back();
      else if (view !== 'dashboard') navigate(() => root('dashboard'));
    },
    create: () => {
      const tab = page.get('tab') ?? caseDetailTab;
      if (view === 'new-case' || view === 'new-client') document.querySelector<HTMLInputElement>('main form input')?.focus();
      else if (view === 'clients' || view.endsWith('-client') || view === 'client-detail') quick('客户');
      else if (view === 'documents' || (view === 'cases' && tab === 'documents')) quick('文书');
      else if (view === 'evidence' || (view === 'cases' && tab === 'evidence')) quick('证据');
      else if (view === 'tasks') quick(page.get('section') === 'calendar' ? '日程' : '任务');
      else if (view === 'quick') quick(target as EntryType);
      else if (view === 'dashboard') quick('任务');
      else quick('案件');
    }
  });
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (composing.current || !caseSearch.trim()) return;
    navigate(() => {
      if (view !== 'search') enter('search');
      setResultQuery(caseSearch.trim());
    });
  };
  const handleSearchEscape = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.ctrlKey && event.key === 'Enter') { event.preventDefault(); return; }
    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (view !== 'search' && caseSearch.trim() && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
      return;
    }
    if (view === 'search' && resultQuery === caseSearch.trim() && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
      event.preventDefault();
      const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.search-result-groups button'));
      if (!rows.length) return;
      const index = rows.findIndex(row => row.hasAttribute('aria-current'));
      if (event.key === 'Enter') { rows[Math.max(0, index)].click(); return; }
      rows[index]?.removeAttribute('aria-current');
      const next = event.key === 'ArrowDown' ? (index + 1) % rows.length : (index <= 0 ? rows.length : index) - 1;
      rows[next].setAttribute('aria-current', 'true');
      rows[next].scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (caseSearch) { setCaseSearch(''); if (view === 'search') setResultQuery(''); return; }
    if (view === 'search') back();
    searchInputRef.current?.blur();
  };

  return <ErrorBoundary><div className="application-shell"><aside className="sidebar" aria-label="主导航"><div className="brand"><ShieldCheck size={22} aria-hidden="true" /><span>律师工作台</span></div><nav>{navigationItems.map(({ label, icon: Icon, view: itemView }) => <button className={itemView === view || (itemView === 'cases' && ['new-case', 'edit-case'].includes(view)) || (itemView === 'clients' && ['new-client', 'client-detail', 'edit-client'].includes(view)) ? 'nav-item active' : 'nav-item'} type="button" key={label} disabled={!itemView} onClick={() => itemView && switchModule(itemView)}><Icon size={18} aria-hidden="true" /><span>{label}</span></button>)}</nav><div className="sidebar-footer"><button className={view === 'settings' ? 'nav-item active' : 'nav-item'} type="button" title="设置" onClick={() => switchModule('settings')}><Settings size={18} aria-hidden="true" /><span>设置</span></button></div></aside>
    <section className="workspace"><header className="topbar"><form className="global-search" onSubmit={submitSearch}><Search size={18} aria-hidden="true" /><input ref={searchInputRef} maxLength={200} autoComplete="off" aria-label="全局搜索案件、客户、文书、证据、争议焦点、任务和日程" onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => { composing.current = false; if (view === 'search') setResultQuery(event.currentTarget.value.trim()); }} value={caseSearch} onChange={(event) => { setCaseSearch(event.target.value); if (!composing.current && view === 'search') setResultQuery(event.target.value.trim()); }} onKeyDown={handleSearchEscape} placeholder="搜索案件、客户、文书、证据或争议焦点" /><kbd>Ctrl K</kbd></form><QuickMenu create={quick} />
    <span className="local-status" data-tone={dirtyCount > 0 ? 'warn' : savingCount > 0 ? 'busy' : 'ok'} title="本地工作区状态">
      <i className="dot" aria-hidden="true" />
      {dirtyCount > 0 ? dirtyCount + ' 处未保存' : savingCount > 0 ? '正在保存' : '本地就绪'}
      {startupState ? ' · 架构 v' + startupState.databaseSchemaVersion : ''}
    </span>
    <button className="notice-button" title="更新公告" aria-label={unread ? '更新公告，有未读内容' : '更新公告'} onClick={() => setReading('notice')}>公告{unread && <i />}</button>
    {reading && <ReadingDialog kind={reading} close={() => {
      const kind = reading;
      setReading(undefined);
      if (kind === 'greeting') setOfferGreeting(false);
      void window.lawyerWorkbench.settings.markRead(kind).then(() => {
        if (kind === 'notice') setUnread(false);
      }).catch(() => setStartupError('阅读状态未保存，请检查工作区写入权限。'));
    }} />}<ThemeToggle onError={setStartupError} /><button className="settings-button" type="button" title="设置" aria-label="设置" onClick={() => switchModule('settings')}><Settings size={19} aria-hidden="true" /></button></header><main className="content"><PageState.Provider value={page}>
      {((view === 'tasks' && target) || view === 'search') && <button className="back-link" onClick={back}>返回上一页</button>}
      {saved > 0 && <span role="status" className="saved-toast">已保存</span>}
      {askUpdates && view === 'dashboard' && !reading && !offerGreeting && !startupError && startupState &&
        <div className="update-prompt">下次有新版时提醒你吗？开启后，启动时会向 GitHub 查询版本，不上传业务资料。
          <button className="text-button" disabled={updatingChoice} onClick={() => void chooseChecks(true)}>开启提醒</button>
          <button className="text-button" disabled={updatingChoice} onClick={() => void chooseChecks(false)}>暂不开启</button>
        </div>}
      {available && view !== 'settings' && <p role="status">发现新版本 {available}。
        <button className="text-button" onClick={() => switchModule('settings')}>查看更新</button>
        <button className="text-button" onClick={() => setAvailable('')}>稍后提醒</button>
        <button className="text-button" onClick={() => void window.lawyerWorkbench.settings.skipVersion(available)
          .then(() => setAvailable('')).catch(() => setStartupError('跳过版本未保存，请重试。'))}>跳过此版本</button>
      </p>}
      {startupError && <p className="startup-warning">{startupError}</p>}
      {view === 'dashboard' && <CaseDashboardView recent={recent} create={quick} openVisit={openVisit} openSchedule={openSchedule} onCreate={createCase} onOpen={openCase} onBrowse={() => switchModule('cases')} onBrowseClients={() => switchModule('clients')}
        onOpenClient={(id) => { void window.lawyerWorkbench.clients.get(id).then(client => { if (client && !client.deletedAt) openClient(client); }).catch(() => setStartupError('客户加载失败，请重试。')); }}
        onOpenCaseTarget={(caseId, tab, targetId) => { void openCaseById(caseId, tab, targetId); }}
        onOpenTasks={() => switchModule('tasks')} />}
      {view === 'quick' && <QuickForm key={target} kind={target as EntryType} initialCase={String(page.get('case') ?? '')} cancel={back} done={() => { notifySave(); restorePage(); }} />}
      {view === 'cases' && <CaseWorkspace selected={selectedCase} detailTab={caseDetailTab} targetId={target} refreshSignal={railRefresh}
        backLabel={history.current.length ? '返回上一页' : undefined}
        onSelect={selectCase} onCreate={createCase} onBack={back}
        onEdit={(record) => navigate(() => { setSelectedCase(record); setView('edit-case'); })}
        onChanged={() => undefined} onCloseTab={closeActiveTab} />}
      {view === 'new-case' && <CaseForm onSave={saveCase} onCancel={back} />}
      {view === 'edit-case' && selectedCase && <CaseForm initialCase={selectedCase} onSave={saveCase} onCancel={() => navigate(() => setView('cases'))} />}
      {view === 'clients' && <ClientList initialQuery="" onCreate={createClient} onOpen={openClient} />}
      {view === 'new-client' && <ClientForm onSave={saveClient} onCancel={back} />}
      {view === 'edit-client' && selectedClient && <ClientForm initialClient={selectedClient} onSave={saveClient} onCancel={() => navigate(() => setView('client-detail'))} />}
      {view === 'client-detail' && selectedClient && <ClientDetail key={selectedClient.id} id={selectedClient.id} backLabel={history.current.length ? '返回上一页' : undefined} onBack={back} onEdit={(client) => navigate(() => { setSelectedClient(client); setView('edit-client'); })} onOpenCase={(id) => { void openCaseById(id); }} />}
      {view === 'documents' && <DocumentWorkspace onOpenCase={(id) => { void openCaseById(id); }} />}
      {view === 'evidence' && <EvidenceWorkspace onOpenCase={(id) => { void openCaseById(id); }} />}
      {view === 'settings' && <SettingsPage onRead={setReading} onChoice={() => { setAskUpdates(false); setAvailable(''); }} available={available} />}
      {view === 'tasks' && <TaskCalendarPage key={target ?? 'list'} targetId={target} onOpenCase={(id) => { void openCaseById(id); }} />}
      {view === 'search' && <GlobalSearchResults key={resultQuery} query={resultQuery} onSchedule={openSchedule} onOpenCase={openCase} onOpenClient={openClient} onOpenCaseWorkspace={openCaseById} />}
      {startupState && <span className="runtime-version">本地数据库结构版本 {startupState.databaseSchemaVersion}</span>}
    </PageState.Provider></main></section></div></ErrorBoundary>;
}
