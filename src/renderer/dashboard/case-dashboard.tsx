import { type ReactElement, useEffect, useState } from 'react';
import { BriefcaseBusiness, FolderOpen, Plus } from 'lucide-react';
import type { CaseDashboard, CaseRecord } from '../../shared/cases';
import type { ClientDashboard } from '../../shared/clients';
import { WorkOverview } from './work-overview';
import type { QuickAction, Visit } from '../components/quick-actions';


interface CaseDashboardProps {
  recent?: Visit[];
  create?: (action: QuickAction) => void;
  openVisit?: (visit: Visit) => void;
  openSchedule?: (id: string, startAt?: string) => void; onCreate(): void; onOpen(record: CaseRecord): void; onBrowse(): void; onBrowseClients(): void; }

export function CaseDashboardView({ recent, create, openVisit, openSchedule, onCreate, onOpen, onBrowse, onBrowseClients }: CaseDashboardProps): ReactElement {
  const [dashboard, setDashboard] = useState<CaseDashboard>();
  const [clientDashboard, setClientDashboard] = useState<ClientDashboard>();
  const [evidenceDashboard, setEvidenceDashboard] = useState<{ evidenceCount: number; pendingEvidenceCount: number; issueCount: number; unresolvedIssueCount: number; recentEvidence: Array<{ id: string; case_id: string; case_name: string; title: string }>; recentIssues: Array<{ id: string; case_id: string; case_name: string; title: string }> }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!window.lawyerWorkbench) { setError('当前页面未连接桌面端案件服务。'); return; }
    void Promise.all([window.lawyerWorkbench.cases.getDashboard(), window.lawyerWorkbench.clients.getDashboard(), window.lawyerWorkbench.dashboard.get()]).then(([caseData, clientData, evidenceData]) => { setDashboard(caseData); setClientDashboard(clientData); setEvidenceDashboard(evidenceData as typeof evidenceDashboard); }).catch(() => setError('工作台数据加载失败，请稍后重试。'));
  }, []);

  return <section className="dashboard-page"><div className="page-heading"><div><p className="eyebrow">案件工作台</p><h1>工作台</h1></div><button className="primary-button" onClick={onCreate}><Plus size={17} /> 新建案件</button></div>
    {error ? <p className="form-error">{error}</p> : !dashboard || !clientDashboard || !evidenceDashboard ? <p className="table-message">正在加载工作台...</p> : <>
      <WorkOverview initial={dashboard} recent={recent} create={create} openVisit={openVisit} openSchedule={openSchedule} onOpen={onOpen} />
      <div className="stat-grid"><button className="stat-card" onClick={onBrowse}><BriefcaseBusiness size={20} /><span>当前案件</span><strong>{dashboard.currentCaseCount}</strong></button><button className="stat-card" onClick={onBrowse}><FolderOpen size={20} /><span>进行中案件</span><strong>{dashboard.inProgressCaseCount}</strong></button><button className="stat-card" onClick={onBrowseClients}><FolderOpen size={20} /><span>客户总数</span><strong>{clientDashboard.totalClientCount}</strong></button><button className="stat-card" onClick={onBrowse}><FolderOpen size={20} /><span>证据总数 / 待整理</span><strong>{evidenceDashboard.evidenceCount} / {evidenceDashboard.pendingEvidenceCount}</strong></button><button className="stat-card" onClick={onBrowse}><FolderOpen size={20} /><span>争议焦点 / 未解决</span><strong>{evidenceDashboard.issueCount} / {evidenceDashboard.unresolvedIssueCount}</strong></button></div>
      <div className="dashboard-columns"><section className="dashboard-section"><div className="section-title"><h2>最近新增证据</h2></div>{evidenceDashboard.recentEvidence.length===0?<p className="subtle-empty">暂无证据</p>:<div className="dashboard-case-list">{evidenceDashboard.recentEvidence.map((item)=><button className="dashboard-case-row" key={item.id} onClick={onBrowse}><span><strong>{item.title}</strong><small>案件：{item.case_name}</small></span></button>)}</div>}</section><section className="dashboard-section"><div className="section-title"><h2>最近新增争议焦点</h2></div>{evidenceDashboard.recentIssues.length===0?<p className="subtle-empty">暂无争议焦点</p>:<div className="dashboard-case-list">{evidenceDashboard.recentIssues.map((item)=><button className="dashboard-case-row" key={item.id} onClick={onBrowse}><span><strong>{item.title}</strong><small>案件：{item.case_name}</small></span></button>)}</div>}</section><section className="dashboard-section"><div className="section-title"><h2>最近修改客户</h2><button className="text-button" onClick={onBrowseClients}>查看客户</button></div>{clientDashboard.recentUpdatedClients.length === 0 ? <p className="subtle-empty">暂无客户</p> : <div className="dashboard-case-list">{clientDashboard.recentUpdatedClients.map((client) => <button className="dashboard-case-row" key={client.id} onClick={onBrowseClients}><span><strong>{client.name}</strong><small>{client.clientType}</small></span><span>{client.caseCount} 件案件</span></button>)}</div>}</section></div>
    </>}
  </section>;
}
