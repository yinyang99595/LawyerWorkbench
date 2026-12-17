import { usePageState } from '../components/page-state';
import { type ReactElement, useEffect, useRef, useState } from 'react';
import { Archive, ArrowLeft, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { CASE_STATUSES, type CaseClientRecord, type CaseRecord, type CaseStatus } from '../../shared/cases';
import { StatusBadge } from './case-list';
import { DocumentPanel } from '../documents/document-panel';
import { EvidencePanel } from '../evidence/evidence-panel';
import { IssuePanel } from '../evidence/issue-panel';
import { MatrixPanel } from '../evidence/matrix-panel';
import { useUnsavedChangesNavigation } from '../components/unsaved-changes-guard';

export type CaseDetailTab = 'overview' | 'documents' | 'evidence' | 'issues' | 'matrix';

interface CaseDetailProps { backLabel?: string; id: string; initialTab?: CaseDetailTab; targetId?: string; onBack(): void; onEdit(record: CaseRecord): void; onChanged(): void; }

const futureTabs = ['时间轴', '当事人', '文书', '证据', '争议焦点', '任务', '法律依据', 'AI助手', '备注'];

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
  useEffect(() => {
    if (!window.lawyerWorkbench) { setError('当前页面未连接桌面端案件服务。'); return; }
    void Promise.all([window.lawyerWorkbench.cases.get(id), window.lawyerWorkbench.cases.getClients(id)]).then(([value, linkedClients]) => { if (value) { setRecord(value); setClients(linkedClients); } else setError('案件不存在或已被永久删除。'); }).catch(() => setError('案件详情加载失败，请稍后重试。'));
  }, [id]);


  const action = async (operation: () => Promise<unknown>, confirmation?: string) => {
    if (confirmation && !window.confirm(confirmation)) return;
    setWorking(true); setError(undefined);
    try { await operation(); onChanged(); const current = await window.lawyerWorkbench.cases.get(id); if (current) setRecord(current); } catch { setError('案件操作失败，请稍后重试。'); } finally { setWorking(false); }
  };
  if (error) return <section className="case-detail"><button className="back-link" onClick={onBack}><ArrowLeft size={17} /> {backLabel ?? '返回案件列表'}</button><p className="form-error">{error}</p></section>;
  if (!record) return <section className="case-detail"><p className="table-message">正在加载案件...</p></section>;
  return <section className="case-detail">
    <button className="back-link" type="button" onClick={onBack}><ArrowLeft size={17} /> {backLabel ?? '返回案件列表'}</button>
    <div className="detail-heading"><div><p className="eyebrow">案件概览</p><h1>{record.caseName}</h1><p className="case-subtitle">{record.caseNumber ?? '未填写案号'} <StatusBadge status={record.status} /></p></div><div className="form-actions">{record.deletedAt ? <button className="secondary-button" disabled={working} onClick={() => action(() => window.lawyerWorkbench.cases.restore(record.id))}><RotateCcw size={16} /> 恢复案件</button> : <><label className="inline-select">状态<select aria-label="案件状态" value={record.status} disabled={working} onChange={(event) => action(() => window.lawyerWorkbench.cases.setStatus(record.id, event.target.value as CaseStatus))}>{CASE_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></label><button className="secondary-button" disabled={working} onClick={() => onEdit(record)}><Pencil size={16} /> 编辑</button>{record.archivedAt ? <button className="secondary-button" disabled={working} onClick={() => action(() => window.lawyerWorkbench.cases.unarchive(record.id))}><RotateCcw size={16} /> 取消归档</button> : <button className="secondary-button" disabled={working} onClick={() => action(() => window.lawyerWorkbench.cases.archive(record.id))}><Archive size={16} /> 归档</button>}<button className="danger-button" disabled={working} onClick={() => action(() => window.lawyerWorkbench.cases.remove(record.id), '将把此案件移入已删除列表，可在之后恢复。是否继续？')}><Trash2 size={16} /> 删除</button></>}</div></div>
    {error && <p className="form-error">{error}</p>}
    <div className="detail-tabs"><button className={tab === 'overview' ? 'detail-tab active' : 'detail-tab'} onClick={() => requestNavigation(() => setTab('overview'))}>概览</button><button className={tab === 'documents' ? 'detail-tab active' : 'detail-tab'} onClick={() => requestNavigation(() => setTab('documents'))}>文书</button><button className={tab === 'evidence' ? 'detail-tab active' : 'detail-tab'} onClick={() => requestNavigation(() => setTab('evidence'))}>证据</button><button className={tab === 'issues' ? 'detail-tab active' : 'detail-tab'} onClick={() => requestNavigation(() => setTab('issues'))}>争议焦点</button><button className={tab === 'matrix' ? 'detail-tab active' : 'detail-tab'} onClick={() => requestNavigation(() => setTab('matrix'))}>证据矩阵</button>{futureTabs.filter((value) => !['文书','证据','争议焦点'].includes(value)).map((future) => <span key={future} className="detail-tab future" title="将在后续模块中提供">{future}</span>)}</div>
    {tab === 'documents' ? <DocumentPanel targetId={initialTab === 'documents' ? targetId : undefined} caseId={record.id} /> : tab === 'evidence' ? <EvidencePanel targetId={initialTab === 'evidence' ? targetId : undefined} caseId={record.id}/> : tab === 'issues' ? <IssuePanel targetId={initialTab === 'issues' ? targetId : undefined} caseId={record.id}/> : tab === 'matrix' ? <MatrixPanel caseId={record.id}/> : <><section className="detail-section"><h2>基本信息</h2><dl className="detail-grid"><Item label="案件类型" value={record.caseType} /><Item label="案件状态"><StatusBadge status={record.status} /></Item><Item label="法院" value={record.court} /><Item label="承办法官" value={record.judge} /><Item label="立案日期" value={record.filingDate} /><Item label="开庭日期" value={record.hearingDate} /><Item label="涉案金额" value={record.amount ? `¥ ${record.amount}` : null} /></dl></section><section className="detail-section"><h2>案件描述</h2><p className="multiline-text">{record.description ?? '未填写'}</p></section><section className="detail-section"><h2>备注</h2><p className="multiline-text">{record.notes ?? '未填写'}</p></section><section className="detail-section"><h2>关联客户</h2>{clients.length === 0 ? <p className="subtle-empty">暂无关联客户</p> : <div className="linked-client-list">{clients.map((client) => <div key={client.id}><strong>{client.name}{client.isPrimary && <span className="relation-badge">委托客户</span>}</strong><small>{client.clientType}{client.deletedAt && ' · 已删除'}</small></div>)}</div>}</section></>}
  </section>;
}

function Item({ label, value, children }: { label: string; value?: string | null; children?: ReactElement }): ReactElement { return <div><dt>{label}</dt><dd>{children ?? value ?? '—'}</dd></div>; }
