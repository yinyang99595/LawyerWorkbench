import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { TaskRecord } from '../../shared/tasks';
import { AsyncActionFeedback, useAsyncAction } from '../components/use-async-action';
import { DangerousActionConfirmation } from '../components/dangerous-action-confirmation';
import { isTaskOverdue } from '../cases/date-labels';
import { toLocalDateString } from './date-suggestion';
import { DueSuggestion } from './due-suggestion';
import { caseTasksDraftKey } from './task-drafts';
import { useTaskDraft } from './use-task-draft';

interface CaseTaskPanelProps {
  caseId: string;
  targetId?: string;
  onRecordOpened?: (kind: 'document' | 'evidence' | 'task', id: string) => void;
  onRecordMissing?: () => void;
  onOpenSource?: (kind: 'document' | 'evidence', id: string) => void;
}

export function CaseTaskPanel({ caseId, targetId, onRecordOpened, onRecordMissing, onOpenSource }: CaseTaskPanelProps): ReactElement {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState('');
  const [dueDraft, setDueDraft] = useState('');
  const [pendingDelete, setPendingDelete] = useState<TaskRecord>();
  const [flashId, setFlashId] = useState<string>();
  const flashTimer = useRef<number | undefined>(undefined);
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();
  const callbacks = useRef({ onRecordOpened, onRecordMissing });
  callbacks.current = { onRecordOpened, onRecordMissing };
  const today = toLocalDateString(new Date());

  const load = useCallback(async () => {
    const result = await window.lawyerWorkbench.tasks.list({ caseId, query: '', scope: 'active', sortBy: 'dueDate', sortDirection: 'asc', limit: 100, offset: 0 });
    setTasks(result.items);
    setLoaded(true);
  }, [caseId]);

  useEffect(() => {
    setLoaded(false);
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

  // 续办目标：找到时记为该案主动打开的任务；任务已删除/已完成移出列表时提示并清理记忆。
  const resolvedTarget = useRef<string | null>(null);
  useEffect(() => {
    if (!targetId || !loaded) return;
    const found = tasks.some(task => task.id === targetId);
    const stamp = `${caseId}:${targetId}`;
    if (resolvedTarget.current === stamp) return;
    if (found) { resolvedTarget.current = stamp; callbacks.current.onRecordOpened?.('task', targetId); }
    else { resolvedTarget.current = stamp; callbacks.current.onRecordMissing?.(); }
  }, [targetId, loaded, tasks, caseId]);
  const targetMissing = Boolean(targetId) && loaded && !tasks.some(task => task.id === targetId);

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

  const draftKey = caseTasksDraftKey(caseId);
  const touched = useRef(false);
  const draftStore = useTaskDraft(draftKey, (stored) => {
    if (touched.current) return;
    setDraft(stored.title);
    setDueDraft(stored.dueDate ?? '');
  });

  const apply = (patch: Partial<{ title: string; due: string }>) => {
    touched.current = true;
    const next = { title: draft, due: dueDraft, ...patch };
    setDraft(next.title);
    setDueDraft(next.due);
    draftStore.scheduleSave({ title: next.title, caseId, dueDate: next.due || null });
  };

  const discardDraft = () => {
    touched.current = true;
    setDraft(''); setDueDraft('');
    void draftStore.clearSaved();
  };

  const create = () => {
    const title = draft.trim();
    if (!title) { showFeedback({ kind: 'error', message: '请填写任务标题。' }); return; }
    if (dueDraft && !/^\d{4}-\d{2}-\d{2}$/.test(dueDraft)) { showFeedback({ kind: 'error', message: '截止日期格式应为 YYYY-MM-DD。' }); return; }
    const effectiveDue = dueDraft || '';
    let created: TaskRecord | null = null;
    void run({
      actionKey: 'task:create',
      execute: async () => {
        const saved = await draftStore.flush();
        if (!saved) throw new Error('草稿暂存失败，输入已保留，请重试。');
        created = await window.lawyerWorkbench.tasks.createFromDraft({
          draftKey, draftId: saved.id,
          title, caseId, status: '待处理', priority: '普通', dueDate: effectiveDue || null,
          description: null, notes: null, sourceType: null, sourceId: null
        });
        if (created?.id) setFlashId(created.id);
      },
      refresh: load,
      successMessage: effectiveDue
        ? `跟进任务已创建，截止日期 ${effectiveDue}。`
        : '跟进任务已创建。未设截止日期，暂不进入到期事项与日历；可在任务行补设期限。',
      failureMessage: '任务创建失败，输入已保留，请重试。',
      onMutationSuccess: () => {
        touched.current = false;
        const createdId = created?.id;
        setDraft(''); setDueDraft('');
        void draftStore.clearSaved(true);
        if (createdId) callbacks.current.onRecordOpened?.('task', createdId);
      }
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

  const showStored = draft.trim().length > 0 && (draftStore.status === 'saved' || (draftStore.hasStored && draftStore.status === 'idle'));

  return <section className="detail-section case-task-panel">
    <div className="section-title"><h2>案件任务</h2><small>{tasks.length} 项待办</small></div>
    {targetMissing && <p className="resume-notice" role="status">上次查看的任务已移除或已完成，已打开本案任务列表。</p>}
    <AsyncActionFeedback feedback={feedback} isWorking={isWorking} />
    <form className="task-quick-add" onSubmit={submit}>
      <input aria-label="新建跟进任务" placeholder="输入跟进任务,回车创建" value={draft} maxLength={200}
        onChange={(event) => apply({ title: event.target.value })} onKeyDown={draftKeyDown} />
      <button type="submit" className="primary-button" disabled={isWorking('task:create')}>{isWorking('task:create') ? '正在创建…' : <><Plus size={16} /> 新建任务</>}</button>
    </form>
    <div className="task-quick-meta">
      <DueSuggestion text={draft} value={dueDraft} onChange={(next) => apply({ due: next })} inputLabel="任务截止日期" allowManual disabled={isWorking('task:create')} />
      {showStored && <span className="draft-status" role="status">草稿已暂存</span>}
      {draftStore.status === 'error' && <span className="draft-status error" role="alert">草稿暂存失败，请检查工作区写入权限。</span>}
      {(draft.trim() || draftStore.hasStored) && <button type="button" className="text-button" onClick={discardDraft}>舍弃草稿</button>}
    </div>
    {tasks.length === 0 ? <p className="subtle-empty">暂无任务。可在上方就地创建跟进任务。</p> : <ul className="case-task-list">
      {tasks.map((task) => {
        const overdue = isTaskOverdue(task.dueDate, today, task.status);
        return <li key={task.id} className={`case-task-row${task.id === targetId ? ' targeted' : ''}${task.id === flashId ? ' flash' : ''}`} data-task-id={task.id} tabIndex={-1}>
          <span className="case-task-main"><strong>{task.title}</strong>
            <small>
              {task.dueDate ? <>{overdue && <em className="overdue-badge">已逾期</em>}截止 {task.dueDate}</> : '无截止日期'} · {task.priority}优先级{task.caseName ? ` · ${task.caseName}` : ''}
              {task.sourceType && task.sourceId && <> · <button type="button" className="text-button inline-source-link" onClick={() => onOpenSource?.(task.sourceType as 'document' | 'evidence', task.sourceId as string)}>查看来源（{task.sourceType === 'document' ? '文书' : '证据'}）</button></>}
            </small>
          </span>
          <span className="case-task-actions">
            {task.status !== '已完成' && <button type="button" className="icon-button" title={'完成：' + task.title} aria-label={'完成：' + task.title} disabled={isWorking(`task:status:${task.id}`)} onClick={() => setStatus(task, '已完成')}><Check size={16} /></button>}
            {task.status === '已完成' && <button type="button" className="icon-button" title={'重新打开：' + task.title} aria-label={'重新打开：' + task.title} disabled={isWorking(`task:status:${task.id}`)} onClick={() => setStatus(task, '待处理')}><RotateCcw size={16} /></button>}
            <button type="button" className="icon-button" title={'删除：' + task.title} aria-label={'删除：' + task.title} disabled={isWorking(`task:status:${task.id}`)} onClick={() => setPendingDelete(task)}><Trash2 size={16} /></button>
          </span>
        </li>;
      })}
    </ul>}
    <DangerousActionConfirmation open={Boolean(pendingDelete)} title="删除任务" objectName={pendingDelete?.title ?? ''}
      impact="该任务将从案件任务列表移除，不再出现在工作台到期事项中。" recoverability="recoverable"
      recoveryText="已删除任务可在「任务与日历」的已删除列表中恢复。" confirmLabel="删除任务"
      onCancel={() => setPendingDelete(undefined)}
      onConfirm={async () => { await window.lawyerWorkbench.tasks.remove(pendingDelete!.id); await load(); }}
      onCompleted={() => setPendingDelete(undefined)} />
  </section>;
}