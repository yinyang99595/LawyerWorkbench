import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, CalendarDays, ChevronLeft, ChevronRight, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { CustomDatePicker } from '../components/custom-date-picker';
import { IconTooltipButton } from '../components/icon-tooltip';
import { useDirtyRegistration, useDirtySnapshot, useUnsavedChangesNavigation } from '../components/unsaved-changes-guard';
import { CasePicker } from '../components/case-picker';
import { usePageState } from '../components/page-state';
import { CALENDAR_EVENT_TYPES, TASK_PRIORITIES, TASK_STATUSES, type CalendarEventRecord, type TaskListRequest, type TaskRecord } from '../../shared/tasks';
import { DangerousActionConfirmation } from '../components/dangerous-action-confirmation';
import { AsyncActionFeedback, useAsyncAction } from '../components/use-async-action';
import { CustomSelect } from '../components/custom-select';

type Section = 'tasks' | 'calendar';
type TaskAction = (actionKey: string, operation: () => Promise<void>, successMessage: string, failureMessage: string, onMutationSuccess?: () => void) => void;
interface TaskCalendarPageProps { targetId?: string; onOpenCase(id: string): void; }

export function TaskCalendarPage({ onOpenCase, targetId }: TaskCalendarPageProps): ReactElement {
  const { requestNavigation } = useUnsavedChangesNavigation();
  const [section, setSection] = usePageState<Section>('section', 'tasks');
  return <section className="case-list-page"><div className="page-heading"><div><p className="eyebrow">办案安排</p><h1>任务与日历</h1></div></div>{!targetId && <div className="list-scope-tabs"><button type="button" className={section === 'tasks' ? 'scope-tab active' : 'scope-tab'} onClick={() => requestNavigation(() => setSection('tasks'))}>任务</button><button type="button" className={section === 'calendar' ? 'scope-tab active' : 'scope-tab'} onClick={() => requestNavigation(() => setSection('calendar'))}>日历</button></div>}{section === 'tasks' ? <TaskPanel targetId={targetId} onOpenCase={onOpenCase} /> : <CalendarPanel targetId={targetId} onOpenCase={onOpenCase} />}</section>;
}

function TaskPanel({ onOpenCase, targetId }: TaskCalendarPageProps): ReactElement {
  const [request, setRequest] = usePageState<TaskListRequest>('request', { query: '', scope: 'active', sortBy: 'dueDate', sortDirection: 'asc', limit: 20, offset: 0 });
  const [result, setResult] = useState<{ items: TaskRecord[]; total: number }>({ items: [], total: 0 });
  const [title, setTitle] = useState(''); const [caseId, setCaseId] = useState(''); const [priority, setPriority] = useState<TaskRecord['priority']>('普通'); const [dueDate, setDueDate] = useState('');
  const [defaultCaseName, setDefaultCaseName] = useState('');
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();
  const { dirty, markClean, restoreBaseline } = useDirtySnapshot({ title, caseId, priority, dueDate });
  useDirtyRegistration({ id: 'task-entry', dirty, saving: isWorking('task:create'), onDiscard: () => {
    const baseline = restoreBaseline();
    setTitle(baseline.title); setCaseId(baseline.caseId); setPriority(baseline.priority); setDueDate(baseline.dueDate);
  } });
  const [, setRelatedCase] = usePageState('case', '');
  const sequence = useRef(0);
  // 新建成功后保留 caseId，连续新建时用案件名称提示当前默认关联案件。
  useEffect(() => {
    if (!caseId) { setDefaultCaseName(''); return undefined; }
    let active = true;
    const casesApi = window.lawyerWorkbench?.cases;
    if (!casesApi || typeof casesApi.get !== 'function') { setDefaultCaseName(''); return undefined; }
    void casesApi.get(caseId).then((record) => {
      if (active) setDefaultCaseName(record && !record.deletedAt ? record.caseName : '');
    }).catch(() => { if (active) setDefaultCaseName(''); });
    return () => { active = false; };
  }, [caseId]);
  const load = useCallback(async () => {
    const id = ++sequence.current;
    if (targetId) {
      const task = await window.lawyerWorkbench.tasks.get(targetId);
      if (id === sequence.current) setRelatedCase(task && !task.deletedAt ? task.caseId ?? '' : '');
      if (id === sequence.current) setResult(task && !task.deletedAt ? { items: [task], total: 1 } : { items: [], total: 0 });
      return;
    }
    const value = await window.lawyerWorkbench.tasks.list(request);
    if (id !== sequence.current) return;
    if (request.offset && request.offset >= value.total) {
      setRequest({ ...request, offset: Math.max(0, Math.ceil(value.total / request.limit) - 1) * request.limit });
    } else setResult(value);
  }, [request, setRequest, setRelatedCase, targetId]);
  useEffect(() => { void load().catch(() => showFeedback({ kind: 'error', message: '任务列表加载失败，请稍后重新加载。' })); }, [load, showFeedback]);
  const runAction: TaskAction = (actionKey, operation, successMessage, failureMessage, onMutationSuccess) => { void run({ actionKey, execute: operation, refresh: load, successMessage, failureMessage, onMutationSuccess }); };
  const create = () => runAction('task:create', async () => { await window.lawyerWorkbench.tasks.create({ title, caseId: caseId || null, status: '待处理', priority, dueDate: dueDate || null, description: null, notes: null, sourceType: null, sourceId: null }); }, '任务已创建。', '任务保存失败，请填写任务标题并检查关联案件后重试。', () => { setTitle(''); setDueDate(''); markClean({ title: '', caseId, priority, dueDate: '' }); });
  const page = Math.floor(request.offset / request.limit) + 1; const pages = Math.max(1, Math.ceil(result.total / request.limit));
  return <>{!targetId && <div className="task-create-form"><input aria-label="任务标题" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="新建任务" /><CasePicker optional label="任务关联案件" value={caseId} onChange={setCaseId} /><CustomSelect aria-label="任务优先级" value={priority} options={TASK_PRIORITIES} onChange={(value) => setPriority(value as TaskRecord['priority'])} /><CustomDatePicker aria-label="任务截止日期" value={dueDate} placeholder="截止日期（可选）" onChange={setDueDate} /><button type="button" className="primary-button" disabled={isWorking('task:create')} data-save onClick={create}><Plus size={16} />{isWorking('task:create') ? '正在创建…' : '新建任务'}</button></div>}{!targetId && caseId && <p className="task-default-case" role="status">连续新建将默认关联案件：<strong>{defaultCaseName || '所选案件'}</strong>（可在上方更换，或选择“不关联案件”解除）</p>}<AsyncActionFeedback feedback={feedback} isWorking={isWorking} />{!targetId && <><div className="list-toolbar"><button className="text-button" onClick={() => setRequest({ query: '', scope: request.scope, sortBy: 'dueDate', sortDirection: 'asc', limit: request.limit, offset: 0 })}>清空筛选</button><input className="case-search" aria-label="搜索任务" value={request.query} onChange={(event) => setRequest({ ...request, query: event.target.value, offset: 0 })} placeholder="搜索任务标题" /><CustomSelect aria-label="任务状态筛选" value={request.status ?? ''} options={[{ value: '', label: '全部状态' }, ...TASK_STATUSES]} onChange={(status) => setRequest({ ...request, status: (status || undefined) as TaskRecord['status'] | undefined, offset: 0 })} /><CustomSelect aria-label="任务排序" value={request.sortBy} options={[{ value: 'dueDate', label: '按截止日期' }, { value: 'updatedAt', label: '按更新时间' }, { value: 'createdAt', label: '按创建时间' }, { value: 'priority', label: '按优先级' }, { value: 'status', label: '按状态' }]} onChange={(sortBy) => setRequest({ ...request, sortBy: sortBy as TaskListRequest['sortBy'], offset: 0 })} /></div><div className="list-scope-tabs"><button type="button" className={request.scope === 'active' ? 'scope-tab active' : 'scope-tab'} onClick={() => setRequest({ ...request, scope: 'active', offset: 0 })}>当前任务</button><button type="button" className={request.scope === 'archived' ? 'scope-tab active' : 'scope-tab'} onClick={() => setRequest({ ...request, scope: 'archived', offset: 0 })}><Archive size={15} /> 已归档</button><button type="button" className={request.scope === 'deleted' ? 'scope-tab active' : 'scope-tab'} onClick={() => setRequest({ ...request, scope: 'deleted', offset: 0 })}><Trash2 size={15} /> 已删除</button></div></>}{result.items.length === 0 ? <p className="subtle-empty">暂无任务</p> : <div className="document-list">{result.items.map((item) => <TaskRow key={item.id} item={item} onOpenCase={onOpenCase} onAction={runAction} isWorking={isWorking} onDeleted={(task) => { showFeedback({ kind: 'success', message: `已将“${task.title}”移入已删除任务范围。` }); void load().catch(() => showFeedback({ kind: 'warning', message: '任务已删除，但列表刷新失败。' })); }} />)}</div>}<div className="pagination"><span>共 {result.total} 项，第 {page}/{pages} 页</span><div><IconTooltipButton className="icon-button" label="上一页" disabled={page <= 1} onClick={() => setRequest({ ...request, offset: Math.max(0, request.offset - request.limit) })}><ChevronLeft size={18} /></IconTooltipButton><IconTooltipButton className="icon-button" label="下一页" disabled={page >= pages} onClick={() => setRequest({ ...request, offset: request.offset + request.limit })}><ChevronRight size={18} /></IconTooltipButton></div></div></>;
}

function TaskRow({ item, onOpenCase, onAction, isWorking, onDeleted }: { item: TaskRecord; onOpenCase(id: string): void; onAction: TaskAction; isWorking(actionKey: string): boolean; onDeleted(task: TaskRecord): void }): ReactElement {
  const [pendingDelete, setPendingDelete] = useState(false);
  const statusKey = `task:status:${item.id}`; const archiveKey = `task:${item.archivedAt ? 'unarchive' : 'archive'}:${item.id}`; const restoreKey = `task:restore:${item.id}`;
  return <div className="document-row"><span><strong title={item.title}>{item.title}</strong><small>{item.priority} · {item.status} · 截止：{item.dueDate ?? '未设置'}{item.caseName ? ` · 案件：${item.caseName}` : ''}</small></span><div>{item.caseId && <IconTooltipButton className="icon-button" label="打开案件" onClick={() => onOpenCase(item.caseId!)}><CalendarDays size={16} /></IconTooltipButton>}{item.deletedAt ? <IconTooltipButton className="icon-button" label="恢复" disabled={isWorking(restoreKey)} onClick={() => onAction(restoreKey, async () => { await window.lawyerWorkbench.tasks.restore(item.id); }, `已恢复“${item.title}”。`, '任务恢复失败，请稍后重试。')}><RotateCcw size={16} /></IconTooltipButton> : <><CustomSelect size="sm" aria-label={`任务状态：${item.title}`} disabled={isWorking(statusKey)} value={item.status} options={TASK_STATUSES} onChange={(status) => onAction(statusKey, async () => { await window.lawyerWorkbench.tasks.setStatus(item.id, status as TaskRecord['status']); }, '任务状态已更新。', '任务状态更新失败，请稍后重试。')} />{item.archivedAt ? <IconTooltipButton className="icon-button" label="取消归档" disabled={isWorking(archiveKey)} onClick={() => onAction(archiveKey, async () => { await window.lawyerWorkbench.tasks.unarchive(item.id); }, '任务已取消归档。', '取消归档失败，请稍后重试。')}><RotateCcw size={16} /></IconTooltipButton> : <IconTooltipButton className="icon-button" label="归档" disabled={isWorking(archiveKey)} onClick={() => onAction(archiveKey, async () => { await window.lawyerWorkbench.tasks.archive(item.id); }, '任务已归档。', '任务归档失败，请稍后重试。')}><Archive size={16} /></IconTooltipButton>}<IconTooltipButton className="icon-button" label="删除任务" onClick={() => setPendingDelete(true)}><Trash2 size={16} /></IconTooltipButton></>}</div><DangerousActionConfirmation open={pendingDelete} title="删除任务" objectName={item.title} impact="任务将进入已删除任务范围。" recoverability="recoverable" recoveryText="可通过当前任务页面的已删除任务范围恢复。" confirmLabel="删除任务" onCancel={() => setPendingDelete(false)} onConfirm={async () => { await window.lawyerWorkbench.tasks.remove(item.id); }} onCompleted={() => { setPendingDelete(false); onDeleted(item); }} /></div>;
}

function CalendarPanel({ onOpenCase, targetId }: TaskCalendarPageProps): ReactElement {
  const initial = useMemo(() => startOfMonth(new Date()), []); const [cursor, setCursor] = usePageState('month', initial); const [events, setEvents] = useState<CalendarEventRecord[]>([]); const [title, setTitle] = useState(''); const [eventType, setEventType] = useState<CalendarEventRecord['eventType']>('日程'); const [startValue, setStartValue] = useState(toInputDateTime(new Date())); const [caseId, setCaseId] = useState(''); const [pendingDelete, setPendingDelete] = useState<CalendarEventRecord>();
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();
  const { dirty, markClean, restoreBaseline } = useDirtySnapshot({ title, eventType, startValue, caseId });
  useDirtyRegistration({ id: 'calendar-entry', dirty, saving: isWorking('calendar:create'), onDiscard: () => {
    const baseline = restoreBaseline();
    setTitle(baseline.title); setEventType(baseline.eventType); setStartValue(baseline.startValue); setCaseId(baseline.caseId);
  } });
  const range = useMemo(() => monthRange(cursor), [cursor]);
  const currentRange = useRef(range);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [, setRelatedCase] = usePageState('case', '');
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    setLoadState('loading');
    try {
      const value = await window.lawyerWorkbench.calendar.list(currentRange.current);
      if (id === request.current) {
        if (targetId) setRelatedCase(value.find(item => item.id === targetId)?.caseId ?? '');
        setEvents(targetId ? value.filter(item => item.id === targetId) : value);
        setLoadState('ready');
      }
    } catch (error) {
      if (id === request.current) {
        setLoadState('failed');
        throw error;
      }
    }
  }, [targetId, setRelatedCase]);
  useEffect(() => {
    currentRange.current = range;
    setEvents([]);
    void load().catch(() => undefined);
  }, [range, load]);
  const create = () => {
    const startDate = parseCalendarStart(startValue);
    if (!startDate) {
      showFeedback({ kind: 'error', message: '请填写有效的日程开始时间（例如 2026-12-27 09:00）。' });
      return;
    }
    void run({ actionKey: 'calendar:create', execute: async () => { await window.lawyerWorkbench.calendar.create({ caseId: caseId || null, title, eventType, startAt: startDate.toISOString(), endAt: null, notes: null }); }, refresh: load, successMessage: '日程已创建。', failureMessage: '日程保存失败，请填写标题和开始时间后重试。', onMutationSuccess: () => { setTitle(''); markClean({ title: '', eventType, startValue, caseId }); } });
  };
  return <><div className="section-title"><h2>{cursor.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' })}</h2>{!targetId && <div><IconTooltipButton className="icon-button" label="上月" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}><ChevronLeft size={17} /></IconTooltipButton><IconTooltipButton className="icon-button" label="下月" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}><ChevronRight size={17} /></IconTooltipButton></div>}</div>{!targetId && <div className="calendar-create-form"><input aria-label="日程标题" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="新建日程" /><CustomSelect aria-label="日程类型" value={eventType} options={CALENDAR_EVENT_TYPES} onChange={(value) => setEventType(value as CalendarEventRecord['eventType'])} /><CustomDatePicker mode="datetime" aria-label="日程开始时间" value={startValue} onChange={setStartValue} /><CasePicker optional label="日程关联案件" value={caseId} onChange={setCaseId} /><button type="button" className="primary-button" disabled={isWorking('calendar:create')} data-save onClick={create}><Plus size={16} />{isWorking('calendar:create') ? '正在创建…' : '新建日程'}</button></div>}<AsyncActionFeedback feedback={feedback} isWorking={isWorking} />{loadState === 'loading' ? (
    <p role="status">正在加载日历…</p>
  ) : loadState === 'failed' ? (
    <div role="alert">日历加载失败，暂时无法确认本月安排。<button type="button" onClick={() => void load().catch(() => undefined)}>重新加载</button></div>
  ) : events.length === 0 ? <p className="subtle-empty">{targetId ? '该日程已删除或时间已变更。' : '本月暂无日程、任务截止或开庭安排。'}</p> : <div className="document-list">{events.map((item) => <div className="document-row" key={item.id}><span><strong title={item.title}>{item.title}</strong><small>{item.eventType} · {formatCalendarDate(item)}{item.caseName ? ` · 案件：${item.caseName}` : ''}</small></span><div>{item.caseId && <IconTooltipButton className="icon-button" label="打开案件" onClick={() => onOpenCase(item.caseId!)}><CalendarDays size={16} /></IconTooltipButton>}{item.source === 'calendar' && <IconTooltipButton className="icon-button" label="删除日程" onClick={() => setPendingDelete(item)}><Trash2 size={16} /></IconTooltipButton>}</div></div>)}</div>}<DangerousActionConfirmation open={Boolean(pendingDelete)} title="删除日程" objectName={pendingDelete?.title ?? ''} impact="日程将进入软删除状态。" recoverability="limited" recoveryText="当前应用没有提供日程恢复入口，不能宣传为可从界面恢复。" confirmLabel="删除日程" onCancel={() => setPendingDelete(undefined)} onConfirm={async () => { if (!pendingDelete) return; try { await window.lawyerWorkbench.calendar.remove(pendingDelete.sourceId); } catch { throw new Error('日程删除失败，请稍后重试。'); } }} onCompleted={() => { const name = pendingDelete?.title ?? '日程'; setPendingDelete(undefined); showFeedback({ kind: 'success', message: `已将“${name}”移入软删除状态。` }); void load().catch(() => showFeedback({ kind: 'warning', message: '日程已删除，但列表刷新失败。' })); }} /></>;
}

/** 严格解析日程开始时间（YYYY-MM-DDTHH:mm 或 YYYY-MM-DD HH:mm），非法时返回 null，避免 new Date('').toISOString() 抛错。 */
function parseCalendarStart(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]); const hour = Number(match[4]); const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day || date.getHours() !== hour || date.getMinutes() !== minute) return null;
  return date;
}

function startOfMonth(value: Date): Date { return new Date(value.getFullYear(), value.getMonth(), 1); }
function monthRange(value: Date): { from: string; to: string } { const from = new Date(value.getFullYear(), value.getMonth(), 1); const to = new Date(value.getFullYear(), value.getMonth() + 1, 1); return { from: from.toISOString(), to: to.toISOString() }; }
function toInputDateTime(value: Date): string { const local = new Date(value.getTime() - value.getTimezoneOffset() * 60000); return local.toISOString().slice(0, 16); }
function formatCalendarDate(item: CalendarEventRecord): string {
  const local = toInputDateTime(new Date(item.startAt));
  return item.source === 'calendar' ? local.replace('T', ' ') : local.slice(0, 10);
}