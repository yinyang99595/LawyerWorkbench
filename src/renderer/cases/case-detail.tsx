import { usePageState } from '../components/page-state';
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Archive, ArrowLeft, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { CASE_STATUSES, type CaseClientRecord, type CaseRecord, type CaseStatus, type CaseUpdateInput } from '../../shared/cases';
import { StatusBadge } from './status-badge';
import { InlineField } from './inline-field';
import { DocumentPanel } from '../documents/document-panel';
import { EvidencePanel } from '../evidence/evidence-panel';
import { IssuePanel } from '../evidence/issue-panel';
import { MatrixPanel } from '../evidence/matrix-panel';
import { CaseTaskPanel } from '../tasks/case-task-panel';
import { useUnsavedChangesNavigation } from '../components/unsaved-changes-guard';
import { CustomSelect } from '../components/custom-select';

export type CaseDetailTab = 'overview' | 'documents' | 'evidence' | 'issues' | 'matrix' | 'tasks';

interface CaseDetailProps { backLabel?: string; id: string; initialTab?: CaseDetailTab; targetId?: string; onBack(): void; onEdit(record: CaseRecord): void; onChanged(): void; }

const futureTabs = ['时间轴', '当事人', '文书', '证据', '争议焦点', '法律依据', 'AI助手', '备注'];

export function CaseDetail({ backLabel, id, initialTab = 'overview', targetId, onBack, onEdit, onChanged }: CaseDetailProps): ReactElement {
  const [record, setRecord] = useState<CaseRecord>();
  const [error, setError] = useState<string>();
  const [working, setWorking] = useState(false);
  const [clients, setClients] = useState<CaseClientRecord[]>([]);
  const [tab, setTab] = usePageState<CaseDetailTab>('tab', initialTab);
  const lastRoute = useRef({ id, initialTab });
  useEffect(() => {
    if (lastRoute.current.id !== id || lastRoute.current.initialTab !== initialTab) setTab(initialTab);
    lastRoute.current = { id, initialTab };
  }, [id, initialTab, setTab]);
  const { requestNavigation } = useUnsavedChangesNavigation();

  const persistMemory = useCallback((nextTab: CaseDetailTab, scrollY: number) => {
    if (!window.lawyerWorkbench.uiPrefs) return;
    void (async () => {
      try {
        const prefs = await window.lawyerWorkbench.uiPrefs.get();
        const existing = prefs.caseMemory[id];
        await window.lawyerWorkbench.uiPrefs.update({ caseMemory: { [id]: { ...(existing ?? { tab: nextTab }), tab: nextTab, scrollY: Math.max(0, Math.round(scrollY)), updatedAt: new Date().toISOString() } } });
      } catch { /* 案件记忆为界面偏好,保存失败不影响工作 */ }
    })();
  }, [id]);
  const changeTab = useCallback((nextTab: CaseDetailTab) => {
    requestNavigation(() => { setTab(nextTab); persistMemory(nextTab, window.scrollY); });
  }, [requestNavigation, setTab, persistMemory]);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => () => { persistMemory(tabRef.current, window.scrollY); }, [persistMemory]);

  // 滚动位置记忆:停止滚动后写入界面偏好,正常退出并重启后仍回到原位置。
  const lastPersistedScroll = useRef<number>(-1);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const current = Math.max(0, Math.round(window.scrollY));
        if (current === lastPersistedScroll.current) return;
        lastPersistedScroll.current = current;
        persistMemory(tabRef.current, current);
      }, 400);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer) clearTimeout(timer);
    };
  }, [persistMemory]);

  useEffect(() => {
    if (targetId || !record) return;
    let active = true;
    void window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => {
      const memory = prefs.caseMemory[id];
      if (!active || !memory?.scrollY) return;
      const target = memory.scrollY;
      // 详情内容(任务/文书等)是异步加载的,分几次重试以保证滚动位置真正落到位。
      const apply = (attempt: number) => {
        if (!active) return;
        window.scrollTo(0, target);
        if (attempt < 6 && Math.abs(window.scrollY - target) > 2) setTimeout(() => apply(attempt + 1), 200);
      };
      requestAnimationFrame(() => apply(0));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [record, id, targetId]);
  useEffect(() => {
    if (!window.lawyerWorkbench) { setError('当前页面未连接桌面端案件服务。'); return; }
    void Promise.all([window.lawyerWorkbench.cases.get(id), window.lawyerWorkbench.cases.getClients(id)]).then(([value, linkedClients]) => { if (value) { setRecord(value); setClients(linkedClients); } else setError('案件不存在或已被永久删除。'); }).catch(() => setError('案件详情加载失败，请稍后重试。'));
  }, [id]);


  const action = async (operation: () => Promise<unknown>, confirmation?: string) => {
    if (confirmation && !window.confirm(confirmation)) return;
    setWorking(true); setError(undefined);
    try { await operation(); onChanged(); const current = await window.lawyerWorkbench.cases.get(id); if (current) setRecord(current); } catch { setError('案件操作失败，请稍后重试。'); } finally { setWorking(false); }
  };

  const saveField = async (field: 'caseName' | 'caseType' | 'court' | 'judge' | 'filingDate' | 'hearingDate' | 'amount' | 'description' | 'notes', next: string) => {
    if (!record) throw new Error('案件尚未加载。');
    const updated = await window.lawyerWorkbench.cases.update({ ...record, [field]: next } as CaseUpdateInput);
    if (updated) setRecord(updated);
    onChanged();
  };

  const [auxCollapsed, setAuxCollapsed] = useState(false);
  const [moreTabsOpen, setMoreTabsOpen] = useState(false);
  const moreTabs = futureTabs.filter((value) => !['文书', '证据', '争议焦点'].includes(value));
  useEffect(() => {
    void window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => setAuxCollapsed(prefs.workspace.auxCollapsed)).catch(() => undefined);
  }, []);
  const toggleAux = () => setAuxCollapsed(current => {
    const next = !current;
    void window.lawyerWorkbench.uiPrefs?.update?.({ workspace: { auxCollapsed: next } }).catch(() => undefined);
    return next;
  });
  if (error) return <section className="case-detail"><button className="back-link" onClick={onBack}><ArrowLeft size={17} /> {backLabel ?? '返回案件列表'}</button><p className="form-error">{error}</p></section>;
  if (!record) return <section className="case-detail"><p className="table-message">正在加载案件...</p></section>;
  return <section className="case-detail">
    <button className="back-link" type="button" onClick={onBack}><ArrowLeft size={17} /> {backLabel ?? '返回案件列表'}</button>
    <div className="detail-heading"><div><p className="eyebrow">案件概览</p><h1 className="detail-title"><InlineField label="案件名称" value={record.caseName} type="title" onSave={(next) => saveField('caseName', next)} /></h1><p className="case-subtitle">{record.caseNumber ?? '未填写案号'} <StatusBadge status={record.status} /></p></div><div className="form-actions">{record.deletedAt ? <button className="secondary-button" disabled={working} onClick={() => action(() => window.lawyerWorkbench.cases.restore(record.id))}><RotateCcw size={16} /> 恢复案件</button> : <><label className="inline-select">状态<CustomSelect aria-label="案件状态" value={record.status} disabled={working} options={CASE_STATUSES} onChange={(status) => action(() => window.lawyerWorkbench.cases.setStatus(record.id, status as CaseStatus))} /></label><button className="secondary-button" disabled={working} onClick={() => onEdit(record)}><Pencil size={16} /> 编辑</button>{record.archivedAt ? <button className="secondary-button" disabled={working} onClick={() => action(() => window.lawyerWorkbench.cases.unarchive(record.id))}><RotateCcw size={16} /> 取消归档</button> : <button className="secondary-button" disabled={working} onClick={() => action(() => window.lawyerWorkbench.cases.archive(record.id))}><Archive size={16} /> 归档</button>}<button className="danger-button" disabled={working} onClick={() => action(() => window.lawyerWorkbench.cases.remove(record.id), '将把此案件移入已删除列表，可在之后恢复。是否继续？')}><Trash2 size={16} /> 删除</button></>}</div></div>
    {error && <p className="form-error">{error}</p>}
    <div className="detail-tabs"><button className={tab === 'overview' ? 'detail-tab active' : 'detail-tab'} onClick={() => changeTab('overview')}>概览</button><button className={tab === 'documents' ? 'detail-tab active' : 'detail-tab'} onClick={() => changeTab('documents')}>文书</button><button className={tab === 'evidence' ? 'detail-tab active' : 'detail-tab'} onClick={() => changeTab('evidence')}>证据</button><button className={tab === 'issues' ? 'detail-tab active' : 'detail-tab'} onClick={() => changeTab('issues')}>争议焦点</button><button className={tab === 'matrix' ? 'detail-tab active' : 'detail-tab'} onClick={() => changeTab('matrix')}>证据矩阵</button><button className={tab === 'tasks' ? 'detail-tab active' : 'detail-tab'} onClick={() => changeTab('tasks')}>任务</button>{moreTabs.length > 0 && <span className="detail-more">
      <button type="button" className="detail-tab" aria-expanded={moreTabsOpen} aria-controls="case-detail-more-tabs" onClick={() => setMoreTabsOpen((current) => !current)}>更多 · {moreTabs.length}</button>
      {moreTabsOpen && <span className="detail-more-menu" id="case-detail-more-tabs" role="menu">
        {moreTabs.map((future) => <span key={future} role="menuitem" className="detail-tab future" title="将在后续模块中提供" aria-disabled="true">{future}</span>)}
      </span>}
    </span>}</div>
    {tab === 'documents' ? <DocumentPanel targetId={initialTab === 'documents' ? targetId : undefined} caseId={record.id} /> : tab === 'evidence' ? <EvidencePanel targetId={initialTab === 'evidence' ? targetId : undefined} caseId={record.id}/> : tab === 'issues' ? <IssuePanel targetId={initialTab === 'issues' ? targetId : undefined} caseId={record.id}/> : tab === 'matrix' ? <MatrixPanel caseId={record.id}/> : tab === 'tasks' ? <CaseTaskPanel caseId={record.id} targetId={initialTab === 'tasks' ? targetId : undefined} /> : <><section className="detail-section"><h2>基本信息</h2><small className="subtle">点击字段就地编辑,保存状态实时显示</small><dl className="detail-grid"><div><dt>案件类型</dt><dd><InlineField label="案件类型" value={record.caseType} onSave={(next) => saveField('caseType', next)} /></dd></div><div><dt>案件状态</dt><dd><StatusBadge status={record.status} /></dd></div><div><dt>法院</dt><dd><InlineField label="法院" value={record.court} onSave={(next) => saveField('court', next)} /></dd></div><div><dt>承办法官</dt><dd><InlineField label="承办法官" value={record.judge} onSave={(next) => saveField('judge', next)} /></dd></div><div><dt>立案日期</dt><dd><InlineField label="立案日期" value={record.filingDate} type="date" onSave={(next) => saveField('filingDate', next)} /></dd></div><div><dt>开庭日期</dt><dd><InlineField label="开庭日期" value={record.hearingDate} type="date" onSave={(next) => saveField('hearingDate', next)} /></dd></div><div><dt>涉案金额</dt><dd><InlineField label="涉案金额" value={record.amount} display={(value) => `¥ ${value}`} onSave={(next) => saveField('amount', next)} /></dd></div></dl></section><section className="detail-section"><h2>案件描述</h2><InlineField label="案件描述" value={record.description} type="multiline" onSave={(next) => saveField('description', next)} /></section><section className="detail-section"><h2>备注</h2><InlineField label="备注" value={record.notes} type="multiline" onSave={(next) => saveField('notes', next)} /></section><section className="detail-section"><div className="section-title"><h2>关联客户</h2><button type="button" className="text-button" aria-expanded={!auxCollapsed} onClick={toggleAux}>{auxCollapsed ? '展开辅助区' : '收起辅助区'}</button></div>{!auxCollapsed && (clients.length === 0 ? <p className="subtle-empty">暂无关联客户</p> : <div className="linked-client-list">{clients.map((client) => <div key={client.id}><strong>{client.name}{client.isPrimary && <span className="relation-badge">委托客户</span>}</strong><small>{client.clientType}{client.deletedAt && ' · 已删除'}</small></div>)}</div>)}</section></>}
  </section>;
}
