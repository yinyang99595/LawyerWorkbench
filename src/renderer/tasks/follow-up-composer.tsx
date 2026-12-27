import { type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useEffect, useRef, useState } from 'react';
import type { TaskRecord } from '../../shared/tasks';
import { toActionableMessage } from '../../shared/errors';
import { DueSuggestion } from './due-suggestion';
import { followUpDraftKey } from './task-drafts';
import { useTaskDraft } from './use-task-draft';

export interface FollowUpSource {
  kind: 'document' | 'evidence';
  id: string;
  title: string;
}

interface FollowUpComposerProps {
  caseId: string;
  source: FollowUpSource;
  /** 收起输入区（取消或创建成功后调用） */
  onClose(): void;
  onCreated(task: TaskRecord): void;
}

/**
 * 材料跟进：在文书 / 证据详情原地输入，自动带入当前案件与来源材料。
 * 任务保存后仍记录来源类型与来源 ID；来源以后被删除，任务本身不受影响。
 */
export function FollowUpComposer({ caseId, source, onClose, onCreated }: FollowUpComposerProps): ReactElement {
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const pending = useRef(false);
  const touched = useRef(false);
  const key = followUpDraftKey(caseId, source.kind, source.id);

  const draft = useTaskDraft(key, (stored) => {
    if (touched.current) return;
    setTitle(stored.title);
    setDueDate(stored.dueDate ?? '');
  });

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const apply = (patch: Partial<{ title: string; dueDate: string }>) => {
    touched.current = true;
    const next = { title, dueDate, ...patch };
    setTitle(next.title); setDueDate(next.dueDate); setError(undefined);
    draft.scheduleSave({ title: next.title, caseId, dueDate: next.dueDate || null });
  };

  const cancel = () => {
    if (busy) return;
    void draft.flush().then(() => onClose()).catch(() => setError('草稿暂存失败，已保留输入内容。请检查工作区写入权限后重试。'));
  };

  const discard = () => {
    touched.current = true;
    setTitle(''); setDueDate(''); setError(undefined);
    void draft.clearSaved();
  };

  const submit = async () => {
    if (pending.current) return;
    const value = title.trim();
    if (!value) { setError('请先写下要跟进的事。'); inputRef.current?.focus(); return; }
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const saved = await draft.flush();
      if (!saved) throw new Error('草稿暂未保存，请重试。');
      const task = await window.lawyerWorkbench.tasks.createFromDraft({
        draftKey: key, draftId: saved.id,
        title: value, caseId, status: '待处理', priority: '普通', dueDate: dueDate || null,
        description: null, notes: null, sourceType: source.kind, sourceId: source.id
      });
      // 成功后保持 pending/busy 直到输入区收起，避免连续回车重复创建。
      await draft.clearSaved(true);
      onCreated(task);
    } catch (error) {
      pending.current = false;
      setBusy(false);
      const detail = error instanceof Error && /来源材料|所属案件|草稿/.test(error.message)
        ? error.message.replace(/^.*?Error:\s*/, '').replace(/^Error:\s*/, '')
        : toActionableMessage(error, '跟进任务创建失败，输入已保留，请重试。');
      setError(detail);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && !composing.current && !busy) { event.preventDefault(); cancel(); return; }
    if (event.key !== 'Enter') return;
    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
    event.preventDefault();
    void submit();
  };

  const showStored = title.trim().length > 0 && (draft.status === 'saved' || (draft.hasStored && draft.status === 'idle'));

  return <form className="follow-up-composer" aria-label={`记个跟进：${source.title}`} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <div className="follow-up-source">来源：{source.kind === 'document' ? '文书' : '证据'} · <strong>{source.title}</strong><span> · 自动关联当前案件</span></div>
    <div className="follow-up-row">
      <input ref={inputRef} autoFocus aria-label="跟进内容" maxLength={200} value={title} disabled={busy}
        placeholder={`对「${source.title}」记个跟进，回车保存`}
        onChange={(event) => apply({ title: event.target.value })}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={onKeyDown} />
      <button type="submit" className="primary-button" data-save disabled={busy}>{busy ? '正在保存…' : '保存跟进'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={cancel}>取消</button>
    </div>
    <div className="follow-up-meta">
      <DueSuggestion text={title} value={dueDate} onChange={(next) => apply({ dueDate: next })} disabled={busy} />
      {showStored && <span className="draft-status" role="status">草稿已暂存</span>}
      {draft.status === 'error' && <span className="draft-status error" role="alert">草稿暂存失败，请检查工作区写入权限。</span>}
      {(title.trim() || draft.hasStored) && <button type="button" className="text-button" disabled={busy} onClick={discard}>舍弃草稿</button>}
    </div>
    {error && <p className="field-error" role="alert">{error}</p>}
  </form>;
}