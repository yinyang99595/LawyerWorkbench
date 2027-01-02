import { ReadingDialog } from './components/reading-dialog';
import { APPLICATION_VERSION } from '../shared/application-identity';
import { QuickMenu } from './components/quick-menu';
import { ThemeToggle } from './components/theme-toggle';
import { IconTooltipButton } from './components/icon-tooltip';
import { ThemeProvider } from './theme/theme-controller';
import { QuickForm, type EntryType } from './components/quick-form';
import { useShortcuts } from './components/use-shortcuts';
import type { QuickAction, Visit } from './components/quick-actions';
import { PageState, usePageScroll } from './components/page-state';
import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Search, Settings, Sparkles } from 'lucide-react';
import { SidebarNav, type SidebarNavItem } from './components/sidebar-nav';
import type { CaseInput, CaseRecord } from '../shared/cases';
import type { ClientInput, ClientRecord } from '../shared/clients';
import type { StartupState } from '../shared/contracts';
import type { AssistantSource } from '../shared/assistant';
import type { DocumentRecord } from '../shared/documents';
import { FocusReadDialog } from './components/focus-read-dialog';
import { AssistantDrawer, type AssistantRunStatus } from './assistant/assistant-drawer';
import { type CaseDetailTab } from './cases/case-detail';
import { CaseForm } from './cases/case-form';
import { CaseWorkspace } from './cases/case-workspace';
import { ClientDetail } from './clients/client-detail';
import { ClientForm } from './clients/client-form';
import { ClientList } from './clients/client-list';
import { ErrorBoundary } from './components/ErrorBoundary';
import { UnsavedChangesProvider, useUnsavedChangesNavigation, useUnsavedChangesStatus } from './components/unsaved-changes-guard';
import { CaseDashboardView } from './dashboard/case-dashboard';
import { GlobalSearchResults, type SearchNavigationItem } from './search/global-search-results';
import { DocumentWorkspace } from './documents/document-workspace';
import { EvidenceWorkspace } from './evidence/evidence-workspace';
import { SettingsPage } from './settings/settings-page';
import { TaskCalendarPage } from './tasks/task-calendar-page';
import { QuickRecordLayer } from './tasks/quick-record-layer';
import { recordMatchesTab } from './cases/case-memory';
import type { TaskRecord } from '../shared/tasks';

type View = 'quick' | 'dashboard' | 'cases' | 'new-case' | 'edit-case' | 'clients' | 'new-client' | 'client-detail' | 'edit-client' | 'documents' | 'evidence' | 'tasks' | 'settings' | 'search';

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
  const [quickRecord, setQuickRecord] = useState<{ initialCaseId: string }>();
  const [recordToast, setRecordToast] = useState<{ taskId: string; caseId: string | null; caseName: string | null; title: string }>();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantOpenTick, setAssistantOpenTick] = useState(0);
  const [assistantOpenFocus, setAssistantOpenFocus] = useState<'input' | 'answer'>('input');
  const assistantOpenRef = useRef(false);
  assistantOpenRef.current = assistantOpen;
  const assistantOpenerRef = useRef<HTMLElement | null>(null);
  const assistantTriggerRef = useRef<HTMLButtonElement>(null);
  const assistantClosedByNavigationRef = useRef(false);
  const [assistantReader, setAssistantReader] = useState<{ document: DocumentRecord; caseId: string; excerpt: string; key: string }>();
  const [assistantReturnTick, setAssistantReturnTick] = useState(0);
  const [assistantSourceNotice, setAssistantSourceNotice] = useState<string>();
  const [settingsFocus, setSettingsFocus] = useState<'ai' | 'rules'>();
  const [settingsFocusTick, setSettingsFocusTick] = useState(0);
  useEffect(() => {
    if (!recordToast) return undefined;
    const timer = setTimeout(() => setRecordToast(undefined), 9000);
    return () => clearTimeout(timer);
  }, [recordToast]);
  const [resultQuery, setResultQuery] = useState('');
  const [searchItems, setSearchItems] = useState<SearchNavigationItem[]>([]);
  const [searchActiveIndex, setSearchActiveIndex] = useState(-1);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const searchExpandedRef = useRef(false);
  searchExpandedRef.current = searchExpanded;
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreSearchFocusRef = useRef(false);
  const searchDebounceRef = useRef<number | undefined>(undefined);
  const [assistantStatus, setAssistantStatus] = useState<AssistantRunStatus>({ phase: 'idle' });
  const [assistantNoticeDismissed, setAssistantNoticeDismissed] = useState(false);
  const activeAssistantRequestRef = useRef<string | undefined>(undefined);
  const composing = useRef(false);
  const handleSearchItemsChange = useCallback((items: SearchNavigationItem[]) => setSearchItems(items), []);
  const handleAssistantStatus = useCallback((status: AssistantRunStatus) => {
    if (status.phase === 'generating') {
      activeAssistantRequestRef.current = status.requestId;
      setAssistantNoticeDismissed(false);
      setAssistantStatus(status);
      return;
    }
    if (status.requestId && activeAssistantRequestRef.current && status.requestId !== activeAssistantRequestRef.current) return;
    setAssistantNoticeDismissed(false);
    setAssistantStatus(status);
  }, []);
  const cancelSearchDebounce = () => {
    if (searchDebounceRef.current !== undefined) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = undefined;
    }
  };
  const scheduleSearchQuery = (value: string) => {
    cancelSearchDebounce();
    const trimmed = value.trim();
    if (!trimmed) {
      setResultQuery('');
      setSearchActiveIndex(-1);
      return;
    }
    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = undefined;
      setResultQuery(trimmed);
    }, 200);
  };
  useEffect(() => () => cancelSearchDebounce(), []);
  useEffect(() => {
    if (view !== 'search') {
      cancelSearchDebounce();
      setResultQuery('');
      setSearchItems([]);
      setSearchActiveIndex(-1);
    }
  }, [view]);
  useEffect(() => { setSearchActiveIndex(-1); }, [resultQuery]);
  useEffect(() => { setSearchActiveIndex(-1); }, [searchItems]);
  useEffect(() => {
    if (assistantOpen && assistantStatus.phase !== 'idle' && assistantStatus.phase !== 'generating') {
      setAssistantStatus({ phase: 'idle' });
    }
  }, [assistantOpen, assistantStatus.phase]);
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
  const openSettingsSection = (section: 'ai' | 'rules') => {
    assistantClosedByNavigationRef.current = true;
    setAssistantOpen(false);
    setSettingsFocus(section);
    setSettingsFocusTick((value) => value + 1);
    switchModule('settings');
  };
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

  const expandSearch = useCallback(() => {
    setSearchExpanded(true);
  }, []);
  const collapseSearch = useCallback(() => {
    restoreSearchFocusRef.current = true;
    setSearchExpanded(false);
  }, []);
  useEffect(() => {
    if (searchExpanded) {
      searchInputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (restoreSearchFocusRef.current) {
      restoreSearchFocusRef.current = false;
      searchTriggerRef.current?.focus({ preventScroll: true });
    }
  }, [searchExpanded]);

  const openAssistant = useCallback((focus: 'input' | 'answer') => {
    if (!assistantOpenRef.current) {
      const active = document.activeElement;
      assistantOpenerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    assistantClosedByNavigationRef.current = false;
    setAssistantOpenFocus(focus);
    setAssistantOpenTick((value) => value + 1);
    setAssistantOpen(true);
  }, []);
  const closeAssistant = useCallback(() => setAssistantOpen(false), []);
  const toggleAssistant = useCallback(() => {
    if (assistantOpenRef.current) setAssistantOpen(false);
    else openAssistant('input');
  }, [openAssistant]);
  const assistantWasOpenRef = useRef(false);
  useEffect(() => {
    if (assistantOpen) { assistantWasOpenRef.current = true; return; }
    if (!assistantWasOpenRef.current) return;
    assistantWasOpenRef.current = false;
    const opener = assistantOpenerRef.current;
    assistantOpenerRef.current = null;
    const suppressed = assistantClosedByNavigationRef.current;
    assistantClosedByNavigationRef.current = false;
    if (suppressed) return;
    const target = opener && opener.isConnected && typeof opener.focus === 'function'
      ? opener
      : assistantTriggerRef.current;
    target?.focus({ preventScroll: true });
  }, [assistantOpen]);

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
  // 切回或打开案件时恢复该案最后使用的页签与主动打开的记录（同名材料按记录 ID 区分）。
  const openCase = (record: CaseRecord) => {
    navigate(() => {
      setSelectedCase(record);
      enter('cases');
      void (window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => {
        const memory = prefs.caseMemory[record.id];
        const tab = memory?.tab ?? 'overview';
        setCaseDetailTab(tab);
        setTarget(memory?.record && recordMatchesTab(memory.record, tab) ? memory.record.id : undefined);
      }).catch(() => { setCaseDetailTab('overview'); setTarget(undefined); }));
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
        const memory = prefs.caseMemory[record.id];
        const tab = memory?.tab ?? 'overview';
        setCaseDetailTab(tab);
        setTarget(memory?.record && recordMatchesTab(memory.record, tab) ? memory.record.id : undefined);
      }).catch(() => { setCaseDetailTab('overview'); setTarget(undefined); }));
    };
    navigate(apply);
  };
  const assistantCase = (view === 'cases' || view === 'edit-case') && selectedCase && !selectedCase.deletedAt
    ? { id: selectedCase.id, caseName: selectedCase.caseName }
    : null;
  const openAssistantSource = async (source: AssistantSource): Promise<void> => {
    setAssistantSourceNotice(undefined);
    const caseId = source.caseId;
    try {
      if (source.sourceType === 'document') {
        const record = await window.lawyerWorkbench.documents.get(source.sourceId);
        if (!record || record.deletedAt) {
          setAssistantSourceNotice('来源文书已删除或不存在，请人工核实。');
          return;
        }
        const readerCaseId = caseId ?? record.caseId;
        if (caseId) await openCaseById(caseId, 'documents', record.id);
        else if (view !== 'cases') await openCaseById(record.caseId, 'documents', record.id);
        setAssistantReader({ document: record, caseId: readerCaseId, excerpt: source.excerpt, key: `${source.key}:${Date.now()}` });
        return;
      }
      if (source.sourceType === 'evidence' && caseId) {
        if (!(await openCaseById(caseId, 'evidence', source.sourceId))) setAssistantSourceNotice('来源证据所在案件已删除或无法打开，请人工核实。');
        return;
      }
      if (source.sourceType === 'issue' && caseId) {
        if (!(await openCaseById(caseId, 'issues', source.sourceId))) setAssistantSourceNotice('来源争议焦点所在案件已删除或无法打开，请人工核实。');
        return;
      }
      if (source.sourceType === 'case') {
        if (!(await openCaseById(source.sourceId, 'overview'))) setAssistantSourceNotice('来源案件已删除或无法打开，请人工核实。');
        return;
      }
      if (source.sourceType === 'task') {
        if (caseId) {
          if (!(await openCaseById(caseId, 'tasks', source.sourceId))) setAssistantSourceNotice('来源任务所在案件已删除或无法打开，请人工核实。');
        } else {
          navigate(() => enter('tasks', source.sourceId));
        }
        return;
      }
      if (source.sourceType === 'calendar_event') {
        navigate(() => enter('tasks', source.sourceId, new Map<string, unknown>([['section', 'calendar']])));
        return;
      }
      if (source.sourceType === 'client') {
        const client = await window.lawyerWorkbench.clients.get(source.sourceId);
        if (!client || client.deletedAt) { setAssistantSourceNotice('来源客户已删除或不存在，请人工核实。'); return; }
        openClient(client);
      }
    } catch {
      setAssistantSourceNotice('来源材料打开失败，请稍后重试或人工核实。');
    }
  };
  const returnFromAssistantReader = () => {
    setAssistantReader(undefined);
    setAssistantReturnTick((value) => value + 1);
  };
  const closeActiveTab = async (id: string, remaining?: string[]): Promise<boolean> => {
    const clear = () => navigate(() => { setSelectedCase(undefined); setCaseDetailTab('overview'); setTarget(undefined); });
    try {
      const prefs = await window.lawyerWorkbench.uiPrefs?.get?.();
      const list = remaining ?? [...(prefs?.caseTabs.pinned ?? []), ...(prefs?.caseTabs.open ?? [])].filter(item => item !== id);
      const nextId = list[list.length - 1];
      if (!nextId) { clear(); return true; }
      const record = await window.lawyerWorkbench.cases.get(nextId);
      if (!record || record.deletedAt) { clear(); return true; }
      const memory = prefs?.caseMemory[nextId];
      const tab = memory?.tab ?? 'overview';
      const nextTarget = memory?.record && recordMatchesTab(memory.record, tab) ? memory.record.id : undefined;
      navigate(() => { setSelectedCase(record); setCaseDetailTab(tab); setTarget(nextTarget); });
      return true;
    } catch {
      // 暂时读不到下一个案件：返回 false，由标签栏保留原标签并提示重试。
      return false;
    }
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
      let targetId = materialId;
      if (!tab) {
        try {
          const stored = await window.lawyerWorkbench.uiPrefs?.get?.();
          const memory = stored?.caseMemory[id];
          if (memory?.tab) targetTab = memory.tab;
          if (!materialId && memory?.record && recordMatchesTab(memory.record, targetTab)) targetId = memory.record.id;
        } catch { targetTab = 'overview'; }
      }
      navigate(() => { setSelectedCase(record); setCaseDetailTab(targetTab); enter('cases', targetId); });
      return true;
    } catch {
      return false;
    }
  };
  const quick = (kind: QuickAction) => {
    if (kind === '案件') return createCase();
    if (kind === '客户') return createClient();
    const related = view === 'cases' || view === 'edit-case'
      ? selectedCase?.id ?? '' : String(page.get('case') ?? '');
    if (kind === '任务') {
      // 快捷记录：不离开当前页面，拨开来电就能先写下来，再决定归属案件。
      setQuickRecord({ initialCaseId: related });
      return;
    }
    if (view === 'quick' && target === kind) {
      document.querySelector<HTMLInputElement>('main form input')?.focus();
      return;
    }
    navigate(() => enter('quick', kind, new Map([['case', related]])));
  };
  const openQuickRecordTask = async (toast: { taskId: string; caseId: string | null }) => {
    setRecordToast(undefined);
    if (toast.caseId) {
      const opened = await openCaseById(toast.caseId, 'tasks', toast.taskId);
      if (opened) return;
    }
    navigate(() => enter('tasks', toast.taskId));
  };
  const quickRecordSaved = (task: TaskRecord, caseName: string | null) => {
    setQuickRecord(undefined);
    setRecordToast({ taskId: task.id, caseId: task.caseId, caseName, title: task.title });
    notifySave();
  };
  const openVisit = (visit: Visit) => {
    if (visit.type === '案件') { void openCaseById(visit.id); return; }
    void window.lawyerWorkbench.clients.get(visit.id).then(client => {
      if (client && !client.deletedAt) openClient(client);
    }).catch(() => setStartupError('客户加载失败，请重试。'));
  };
  // 首页「最近访问 · 继续查看」：返回 false 时入口保留在原地，用户可再次点击重试。
  const resumeVisit = async (visit: Visit): Promise<boolean> => {
    if (visit.type === '案件') return openCaseById(visit.id);
    try {
      const client = await window.lawyerWorkbench.clients.get(visit.id);
      if (!client || client.deletedAt) return false;
      openClient(client);
      return true;
    } catch {
      return false;
    }
  };
  useShortcuts({
    search: () => {
      if (composing.current) return;
      if (!searchExpandedRef.current) {
        expandSearch();
        return;
      }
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
    cancelSearchDebounce();
    const trimmed = caseSearch.trim();
    navigate(() => {
      if (view !== 'search') enter('search');
      setResultQuery(trimmed);
    });
  };
  const activeSearchItem = view === 'search' && resultQuery === caseSearch.trim() && searchActiveIndex >= 0
    ? searchItems[searchActiveIndex]
    : undefined;
  const searchSelectionStatus = activeSearchItem
    ? `第 ${searchActiveIndex + 1}/${searchItems.length} 项 · ${activeSearchItem.type} · ${activeSearchItem.name}`
    : undefined;
  const handleSearchEscape = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.ctrlKey && event.key === 'Enter') { event.preventDefault(); return; }
    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (view !== 'search' && caseSearch.trim() && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      cancelSearchDebounce();
      event.currentTarget.form?.requestSubmit();
      return;
    }
    if (view === 'search' && resultQuery === caseSearch.trim() && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
      event.preventDefault();
      if (!searchItems.length) return;
      if (event.key === 'Enter') {
        const target = searchItems[searchActiveIndex >= 0 && searchActiveIndex < searchItems.length ? searchActiveIndex : 0];
        if (target) document.getElementById(target.id)?.click();
        return;
      }
      const next = event.key === 'ArrowDown'
        ? (searchActiveIndex + 1) % searchItems.length
        : (searchActiveIndex <= 0 ? searchItems.length : searchActiveIndex) - 1;
      setSearchActiveIndex(next);
      const item = searchItems[next];
      if (item) document.getElementById(item.id)?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (event.key !== 'Escape') return;
    // Esc 收起搜索胶囊并把焦点还给入口；保留当前查询文本与结果页，便于再次展开继续。
    event.preventDefault();
    event.stopPropagation();
    collapseSearch();
  };

  // AI 小助理全局快捷键：Ctrl+Shift+A 打开/收起右侧抽屉；输入法组词期间或模态确认框打开时不触发。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
        if (assistantOpenRef.current) setAssistantOpen(false);
        else openAssistant('input');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openAssistant]);

  const navItems: SidebarNavItem[] = [
    { id: 'dashboard', label: '工作台', active: view === 'dashboard', onActivate: () => switchModule('dashboard') },
    { id: 'briefcase', label: '案件', active: view === 'cases' || ['new-case', 'edit-case'].includes(view), onActivate: () => switchModule('cases') },
    { id: 'users', label: '客户', active: view === 'clients' || ['new-client', 'client-detail', 'edit-client'].includes(view), onActivate: () => switchModule('clients') },
    { id: 'file', label: '文书', active: view === 'documents', onActivate: () => switchModule('documents') },
    { id: 'folder', label: '证据', active: view === 'evidence', onActivate: () => switchModule('evidence') },
    { id: 'calendar', label: '任务与日历', active: view === 'tasks', onActivate: () => switchModule('tasks') }
  ];
  const footerNavItems: SidebarNavItem[] = [
    { id: 'settings', label: '设置', title: '设置', active: view === 'settings', onActivate: () => switchModule('settings') }
  ];
  const assistantPhaseLabel = assistantStatus.phase === 'generating'
    ? '正在生成'
    : assistantStatus.phase === 'completed'
      ? '已完成，可查看回答'
      : assistantStatus.phase === 'failed'
        ? '生成失败'
        : assistantStatus.phase === 'stopped'
          ? '已停止'
          : '';
  const assistantNoticeText = assistantStatus.phase === 'completed'
    ? 'AI 回答已完成'
    : assistantStatus.phase === 'failed'
      ? 'AI 回答生成失败'
      : assistantStatus.phase === 'stopped'
        ? 'AI 回答已停止'
        : '';
  useEffect(() => {
    if (assistantOpen || !assistantNoticeText || assistantNoticeDismissed) return undefined;
    const timer = window.setTimeout(() => setAssistantNoticeDismissed(true), 8000);
    return () => window.clearTimeout(timer);
  }, [assistantOpen, assistantNoticeText, assistantNoticeDismissed, assistantStatus.phase]);

  return <ErrorBoundary><div className="application-shell"><div className="app-backdrop" aria-hidden="true" /><SidebarNav items={navItems} footerItems={footerNavItems} />
    <section className="workspace"><header className="topbar"><div className={searchExpanded ? 'global-search-slot expanded' : 'global-search-slot'}>
      {!searchExpanded && <button
        ref={searchTriggerRef}
        type="button"
        className="global-search-trigger"
        aria-label="全局搜索案件、客户、文书、证据、争议焦点、任务和日程"
        aria-expanded={false}
        aria-controls="global-search-input"
        aria-keyshortcuts="Control+K"
        onClick={expandSearch}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && view === 'search') {
            event.preventDefault();
            back();
          }
        }}
      >
        <Search size={18} aria-hidden="true" />
        <span className="global-search-placeholder" aria-hidden="true">搜索案件、客户、文书、证据或争议焦点</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>}
      {searchExpanded && <form className="global-search expanded" role="search" onSubmit={submitSearch}>
        <Search size={18} aria-hidden="true" />
        <input
          id="global-search-input"
          ref={searchInputRef}
          maxLength={200}
          autoComplete="off"
          aria-label="全局搜索案件、客户、文书、证据、争议焦点、任务和日程"
          aria-autocomplete="list"
          aria-activedescendant={activeSearchItem?.id}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(event) => {
            composing.current = false;
            if (view === 'search') scheduleSearchQuery(event.currentTarget.value);
          }}
          value={caseSearch}
          onChange={(event) => {
            setCaseSearch(event.target.value);
            if (!composing.current && view === 'search') scheduleSearchQuery(event.target.value);
          }}
          onKeyDown={handleSearchEscape}
          placeholder="搜索案件、客户、文书、证据或争议焦点"
        />
        <kbd aria-hidden="true">Ctrl K</kbd>
      </form>}
    </div><QuickMenu create={quick} /><button ref={assistantTriggerRef} type="button" className={assistantOpen ? 'assistant-trigger active' : 'assistant-trigger'} aria-expanded={assistantOpen} aria-controls="assistant-drawer" aria-keyshortcuts="Control+Shift+A" aria-busy={assistantStatus.phase === 'generating' || undefined} aria-label={`${assistantPhaseLabel ? `AI 小助理，${assistantPhaseLabel}` : 'AI 小助理'}（Ctrl+Shift+A）`} title={`AI 小助理（Ctrl+Shift+A）${assistantPhaseLabel ? ` · ${assistantPhaseLabel}` : ''}`} onClick={toggleAssistant}><Sparkles size={16} aria-hidden="true" /> AI 小助理<span className="assistant-trigger-status" data-phase={assistantStatus.phase} aria-hidden="true" /><kbd>Ctrl Shift A</kbd></button>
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
    }} />}<ThemeToggle onError={setStartupError} /><IconTooltipButton className="settings-button" label="设置" onClick={() => switchModule('settings')}><Settings size={19} aria-hidden="true" /></IconTooltipButton></header>
    {!assistantOpen && assistantNoticeText && !assistantNoticeDismissed && <div className="assistant-background-notice">
      <span aria-hidden="true">{assistantNoticeText}</span>
      <span className="assistant-background-notice-actions">
        <button type="button" className="text-button" onClick={() => openAssistant('answer')}>查看</button>
        <button type="button" className="text-button" aria-label="关闭后台状态提示" onClick={() => setAssistantNoticeDismissed(true)}>关闭</button>
      </span>
    </div>}
    {!assistantOpen && assistantNoticeText && <p className="sr-only" role="status">{assistantNoticeText}</p>}
    <main className="content"><PageState.Provider value={page}>
      {((view === 'tasks' && target) || view === 'search') && <button className="back-link" onClick={back}>返回上一页</button>}
      {saved > 0 && <span role="status" className="saved-toast">已保存</span>}
      {recordToast && <div className="record-toast" role="status">
        <span>{recordToast.caseId ? `已记入${recordToast.caseName ?? '所属案件'}` : '已保存任务'}</span>
        <span aria-hidden="true"> · </span>
        <button type="button" className="text-button" onClick={() => void openQuickRecordTask(recordToast)}>查看任务</button>
      </div>}
      {quickRecord && <QuickRecordLayer initialCaseId={quickRecord.initialCaseId} onClose={() => setQuickRecord(undefined)} onSaved={quickRecordSaved} />}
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
      {assistantSourceNotice && <p className="startup-warning" role="alert">{assistantSourceNotice}</p>}
      {view === 'dashboard' && <CaseDashboardView recent={recent} create={quick} openVisit={openVisit} onResumeVisit={resumeVisit} openSchedule={openSchedule} onCreate={createCase} onOpen={openCase} onBrowse={() => switchModule('cases')} onBrowseClients={() => switchModule('clients')}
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
      {view === 'settings' && <SettingsPage onRead={setReading} onChoice={() => { setAskUpdates(false); setAvailable(''); }} available={available} focusSection={settingsFocus} focusTick={settingsFocusTick} />}
      {view === 'tasks' && <TaskCalendarPage key={target ?? 'list'} targetId={target} onOpenCase={(id) => { void openCaseById(id); }} />}
      {view === 'search' && <GlobalSearchResults query={resultQuery} activeIndex={searchActiveIndex} selectionStatus={searchSelectionStatus} onItemsChange={handleSearchItemsChange} onSchedule={openSchedule} onOpenCase={openCase} onOpenClient={openClient} onOpenCaseWorkspace={openCaseById} />}
      {startupState && <span className="runtime-version">本地数据库结构版本 {startupState.databaseSchemaVersion}</span>}
    </PageState.Provider></main></section>
    <AssistantDrawer
      open={assistantOpen}
      openTick={assistantOpenTick}
      openFocus={assistantOpenFocus}
      onClose={closeAssistant}
      currentCase={assistantCase}
      onOpenSource={(source) => { void openAssistantSource(source); }}
      onReturnToAnswer={returnFromAssistantReader}
      returnTick={assistantReturnTick}
      readerOpen={Boolean(assistantReader)}
      onOpenSettings={() => openSettingsSection('ai')}
      onOpenRules={() => openSettingsSection('rules')}
      onStatusChange={handleAssistantStatus}
    />
    {assistantReader && <FocusReadDialog
      document={assistantReader.document}
      caseId={assistantReader.caseId}
      highlightExcerpt={assistantReader.excerpt}
      highlightKey={assistantReader.key}
      persistReadingState={false}
      onClose={() => setAssistantReader(undefined)}
      onReturnToAnswer={returnFromAssistantReader}
    />}
  </div></ErrorBoundary>;
}
