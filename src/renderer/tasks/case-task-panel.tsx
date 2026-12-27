import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { TaskRecord } from '../../shared/tasks';
import { AsyncActionFeedback, useAsyncAction } from '../components/use-async-action';
import { DangerousActionConfirmation } from '../components/dangerous-action-confirmation';
import { CustomDatePicker } from '../components/custom-date-picker';

interface CaseTaskPanelProps { caseId: string; targetId?: string; }

const taskDraftStore = new Map<string, { title: string; due: string }>();

export function CaseTaskPanel({ caseId, targetId }: CaseTaskPanelProps): ReactElement {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [draft, setDraft] = useState('');
  const [dueDraft, setDueDraft] = useState('');
  const [pendingDelete, setPendingDelete] = useState<TaskRecord>();
  const [flashId, setFlashId] = useState<string>();
  const flashTimer = useRef<number | undefined>(undefined);
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();

  const load = useCallback(async () => {
    const result = await window.lawyerWorkbench.tasks.list({ caseId, query: '', scope: 'active', sortBy: 'dueDate', sortDirection: 'asc', limit: 100, offset: 0 });
    setTasks(result.items);
  }, [caseId]);

  useEffect(() => {
    void load().catch(() => showFeedback({ kind: 'error', message: '任务列表加载失败，请稍后重试。' }));
  }, [load, showFeedback]);

  useEffect(() => {
    if (!targetId || !tasks.length) return;
    const row = /^[A-Za-z0-9_-]{1,128}$/.test(targetId)
      ? document.querySelector<HTMLElement>(`[data-task-id="${targetId}"]`)
      : null;
    row?.scrollIntoView?.({ block: 'nearest' });
    row?.focus?.();
  }, [targetId, tasks]);

  // 新建任务后把新行带入视口并做 1.2 秒青色高亮脉冲,让用户立刻看到结果落在哪里。
  useEffect(() => {
    if (!flashId) return undefined;
    const row = document.querySelector<HTMLElement>(`[data-task-id="${flashId}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
    row?.focus?.();
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlashId(undefined), 1200);
    return () => { if (flashTimer.current) window.clearTimeout(flashTimer.current); };
  }, [flashId, tasks]);

  useEffect(() => {
    const stored = taskDraftStore.get(caseId);
    setDraft(stored?.title ?? '');
    setDueDraft(stored?.due ?? '');
  }, [caseId]);

  const create = () => {
    const title = draft.trim();
    if (!title) { showFeedback({ kind: 'error', message: '请填写任务标题。' }); return; }
    if (dueDraft && !/^\d{4}-\d{2}-\d{2}$/.test(dueDraft)) { showFeedback({ kind: 'error', message: '截止日期格式应为 YYYY-MM-DD。' }); return; }
    const titleDate = title.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
    const effectiveDue = dueDraft || titleDate;
    void run({
      actionKey: 'task:create',
      execute: async () => {
        const created = await window.lawyerWorkbench.tasks.create({ title, caseId, status: '待处理', priority: '普通', dueDate: effectiveDue || null, description: null, notes: null });
        if (created?.id) setFlashId(created.id);
      },
      refresh: load,
      successMessage: effectiveDue
        ? (dueDraft ? '跟进任务已创建。' : `跟进任务已创建，并从标题识别截止日期 ${effectiveDue}，已进入到期事项与日历。`)
        : '跟进任务已创建。未设截止日期，暂不进入到期事项与日历；可在任务行补设期限。',
      failureMessage: '任务创建失败，输入已保留，请重试。',
      onMutationSuccess: () => { taskDraftStore.delete(caseId); setDraft(''); setDueDraft(''); }
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); create(); };
  const draftKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) { event.preventDefault(); return; }
    if (event.key === 'Enter') { event.preventDefault(); create(); }
  };

  const setStatus = (task: TaskRecord, status: TaskRecord['status']) => {
    void run({
      actionKey: `task:status:${task.id}`,
      execute: async () => { await window.lawyerWorkbench.tasks.setStatus(task.id, status); },
      refresh: load,
      successMessage: status === '已完成' ? '任务已标记完成。' : '任务已重新打开。',
      failureMessage: '任务状态更新失败，请重试。'
    });
  };

  return <section className="detail-section case-task-panel">
    <div className="section-title"><h2>案件任务</h2><small>{tasks.length} 项待办</small></div>
    <AsyncActionFeedback feedback={feedback} isWorking={isWorking} />
    <form className="task-quick-add" onSubmit={submit}>
      <input aria-label="新建跟进任务" placeholder="输入跟进任务,回车创建" value={draft} maxLength={200}
        onChange={(event) => { const v = event.target.value; setDraft(v); if (v || dueDraft) taskDraftStore.set(caseId, { title: v, due: dueDraft }); else taskDraftStore.delete(caseId); }} onKeyDown={draftKeyDown} />
      <CustomDatePicker aria-label="任务截止日期" value={dueDraft} placeholder="截止日期（可选）" onChange={(value) => { setDueDraft(value); if (draft || value) taskDraftStore.set(caseId, { title: draft, due: value }); else taskDraftStore.delete(caseId); }} title="可选:设置截止日期后将出现在首页到期事项" />
      <button type="submit" className="primary-button" disabled={isWorking('task:create')}>{isWorking('task:create') ? '正在创建…' : <><Plus size={16} /> 新建任务</>}</button>
    </form>
    {tasks.length === 0 ? <p className="subtle-empty">暂无任务。可在上方就地创建跟进任务。</p> : <ul className="case-task-list">
      {tasks.map((task) => <li key={task.id} className={`case-task-row${task.id === targetId ? ' targeted' : ''}${task.id === flashId ? ' flash' : ''}`} data-task-id={task.id} tabIndex={-1}>
        <span className="case-task-main"><strong>{task.title}</strong><small>{task.dueDate ? `截止 ${task.dueDate}` : '无截止日期'} · {task.priority}优先级{task.caseName ? ` · ${task.caseName}` : ''}</small></span>
        <span className="case-task-actions">
          {task.status !== '已完成' && <button type="button" className="icon-button" title={'完成：' + task.title} aria-label={'完成：' + task.title} disabled={isWorking(`task:status:${task.id}`)} onClick={() => setStatus(task, '已完成')}><Check size={16} /></button>}
          {task.status === '已完成' && <button type="button" className="icon-button" title={'重新打开：' + task.title} aria-label={'重新打开：' + task.title} disabled={isWorking(`task:status:${task.id}`)} onClick={() => setStatus(task, '待处理')}><RotateCcw size={16} /></button>}
          <button type="button" className="icon-button" title={'删除：' + task.title} aria-label={'删除：' + task.title} disabled={isWorking(`task:status:${task.id}`)} onClick={() => setPendingDelete(task)}><Trash2 size={16} /></button>
        </span>
      </li>)}
    </ul>}
    <DangerousActionConfirmation open={Boolean(pendingDelete)} title="删除任务" objectName={pendingDelete?.title ?? ''}
      impact="该任务将从案件任务列表移除，不再出现在工作台到期事项中。" recoverability="recoverable"
      recoveryText="已删除任务可在「任务与日历」的已删除列表中恢复。" confirmLabel="删除任务"
      onCancel={() => setPendingDelete(undefined)}
      onConfirm={async () => { await window.lawyerWorkbench.tasks.remove(pendingDelete!.id); await load(); }}
      onCompleted={() => setPendingDelete(undefined)} />
  </section>;
}
