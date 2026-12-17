import { useEffect, useRef, useState } from 'react';
import type { CaseDashboard, CaseRecord } from '../../shared/cases';
import { actions, type QuickAction, type Visit } from '../components/quick-actions';

interface Props {
  initial: CaseDashboard;
  recent?: Visit[];
  create?: (action: QuickAction) => void;
  openVisit?: (visit: Visit) => void;
  openSchedule?: (id: string, startAt?: string) => void;
  onOpen(record: CaseRecord): void;
}

export function WorkOverview({ initial, recent, create, openVisit, openSchedule, onOpen }: Props) {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [visits, setVisits] = useState<Array<Visit & { name: string }>>([]);
  const version = useRef(0);
  useEffect(() => {
    let active = true;
    const api = window.lawyerWorkbench;
    void Promise.all((recent ?? []).map(async visit => {
      const record = await (visit.type === '案件' ? api.cases : api.clients).get(visit.id);
      if (!record || record.deletedAt) return null;
      return { ...visit, name: 'caseName' in record ? record.caseName : record.name };
    })).then(rows => { if (active) setVisits(rows.filter(row => row !== null)); })
      .catch(() => { if (active) setError('最近访问加载失败。'); });
    return () => { active = false; };
  }, [recent]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, midnight.getTime() - now.getTime() + 50);
      const id = ++version.current;
      void window.lawyerWorkbench.cases.getDashboard().then(next => {
        if (id === version.current) setData(next);
      }).catch(() => { if (id === version.current) setError('工作安排刷新失败，请重新打开工作台。'); });
    };
    const now = new Date();
    timer = setTimeout(refresh, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 50);
    window.addEventListener('focus', refresh);
    return () => { clearTimeout(timer); window.removeEventListener('focus', refresh); };
  }, []);

  const complete = async (id: string) => {
    if (busy) return;
    setBusy(id); setError('');
    try {
      await window.lawyerWorkbench.tasks.setStatus(id, '已完成');
      version.current++;
      setData(current => ({ ...current, deadlines: current.deadlines.filter(task => task.id !== id) }));
    } catch { setError('任务完成失败，已保留待办，请稍后重试。'); }
    finally { setBusy(''); }
  };

  const tasks = data.deadlines ?? [];
  const appointments = data.appointments ?? [];
  const today = tasks.filter(t => t.dueDate === data.today);
  const overdue = tasks.filter(t => t.dueDate < data.today);
  const soon = tasks.filter(t => t.dueDate > data.today);
  const rows = (items: typeof tasks) => items.map(task => <div className="work-row" key={task.id}>
    <input type="checkbox" checked={false} disabled={Boolean(busy)} aria-label={'完成' + task.title} onChange={() => void complete(task.id)} />
    <button className="dashboard-case-row" onClick={() => openSchedule?.(task.id)}>
      <span><strong>{task.title}</strong><small>{task.caseName ?? '未关联案件'}</small></span>
      <time className={task.dueDate < data.today ? 'late' : 'soon'}>{task.dueDate}</time>
    </button>
  </div>);

  return <>
    <div className="work-stats">
      <div>今日待办<strong>{today.length}</strong></div>
      <div className="soon">临近截止 · 7 天<strong>{soon.length}</strong></div>
      <div>近期庭审 · 30 天<strong>{data.upcomingHearings.length}</strong></div>
      <div className="late">已逾期<strong>{overdue.length}</strong></div>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dashboard-columns">
      <section className="dashboard-section">
        <h2>今日工作</h2>
        {!today.length && !appointments.length && <p className="subtle-empty">今天暂无待办或日程。</p>}
        {appointments.map(event => <button className="dashboard-case-row" key={event.id} onClick={() => openSchedule?.(event.id, event.startAt)}>
          <span>{event.title}<small>{event.caseName}</small></span>{new Date(event.startAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
        </button>)}
        {rows(today)}
        {overdue.length > 0 && <><h3 className="late">已逾期</h3>{rows(overdue)}</>}
        {soon.length > 0 && <><h3 className="soon">临近截止</h3>{rows(soon)}</>}
      </section>
      <section className="dashboard-section">
        <h2>常用操作</h2>
        <div className="work-actions">{actions.map(action => <button className="secondary-button" key={action} onClick={() => create?.(action)}>＋ {action}</button>)}</div>
        <h2>即将开庭</h2>
        {!data.upcomingHearings.length && <p className="subtle-empty">近期暂无庭审。</p>}
        {data.upcomingHearings.map(record => <button key={record.id} className="dashboard-case-row" onClick={() => onOpen(record)}>
          <span>{record.caseName}<small>{record.caseNumber ?? record.court}</small></span>{record.hearingDate}
        </button>)}
        <h2>最近访问</h2>
        {!visits.length && <p className="subtle-empty">暂无最近访问记录。</p>}
        {visits.map(visit => <button className="dashboard-case-row" key={visit.type + visit.id} onClick={() => openVisit?.(visit)}>
          {visit.name}<small>{visit.type}</small>
        </button>)}
      </section>
    </div>
  </>;
}
