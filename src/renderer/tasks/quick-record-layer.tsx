import { type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { TaskRecord } from '../../shared/tasks';
import { CasePicker } from '../components/case-picker';
import { useFocusRestoreOnClose } from '../components/use-focus-restore';
import { IconTooltipButton } from '../components/icon-tooltip';
import { useModalFocusTrap } from '../components/use-modal-focus-trap';
import { DueSuggestion } from './due-suggestion';
import { QUICK_RECORD_DRAFT_KEY, shortCaseName } from './task-drafts';
import { useTaskDraft } from './use-task-draft';

interface QuickRecordLayerProps {
  /** 打开时默认带入的案件（在案件材料页或阅读器内发起时为当前案件）；用户可改为其他案件或不关联。 */
  initialCaseId: string;
  onClose(): void;
  onSaved(task: TaskRecord, caseName: string | null): void;
}

/**
 * 快捷记录输入层：光标直接落在内容框，可以先写再选案件；
 * 保存前紧邻保存按钮显示归属案件；未提交内容自动暂存到工作区数据库。
 */
export function QuickRecordLayer({ initialCaseId, onClose, onSaved }: QuickRecordLayerProps): ReactElement {
  const [title, setTitle] = useState('');
  const [caseId, setCaseId] = useState(initialCaseId);
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [caseInfo, setCaseInfo] = useState<{ id: string; name: string } | null>(null);
  const [caseError, setCaseError] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const pending = useRef(false);
  const closing = useRef(false);
  const touched = useRef(false);
  const initialCase = useRef(initialCaseId);
  useFocusRestoreOnClose();
  useModalFocusTrap(dialogRef);

  const draft = useTaskDraft(QUICK_RECORD_DRAFT_KEY, (stored) => {
    if (touched.current) return;
    setTitle(stored.title);
    setCaseId(stored.caseId ?? '');
    setDueDate(stored.dueDate ?? '');
  });

  useEffect(() => {
    // 焦点陷阱会在首帧把焦点放到第一个可聚焦元素；下一帧再把光标放回内容框。
    const frame = window.requestAnimationFrame(() => textareaRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!caseId) { setCaseInfo(null); setCaseError(false); return undefined; }
    let active = true;
    setCaseError(false);
    const api = window.lawyerWorkbench?.cases;
    if (!api?.get) { setCaseError(true); return undefined; }
    void api.get(caseId).then((record) => {
      if (!active) return;
      if (record && !record.deletedAt) setCaseInfo({ id: caseId, name: record.caseName });
      else { setCaseInfo(null); setCaseError(true); }
    }).catch(() => { if (active) setCaseError(true); });
    return () => { active = false; };
  }, [caseId]);

  const apply = (patch: Partial<{ title: string; caseId: string; dueDate: string }>) => {
    if (pending.current || closing.current) return;
    touched.current = true;
    const next = { title, caseId, dueDate, ...patch };
    setTitle(next.title); setCaseId(next.caseId); setDueDate(next.dueDate);
    setError(undefined);
    draft.scheduleSave({ title: next.title, caseId: next.caseId || null, dueDate: next.dueDate || null });
  };

  const close = () => {
    if (closing.current || pending.current) return;
    closing.current = true;
    void draft.flush().then(() => {
      onClose();
    }).catch(() => {
      closing.current = false;
      setError('草稿暂存失败，已保留输入内容。请检查工作区写入权限后重试。');
    });
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  // 焦点在归属案件选择器等控件上时，Esc 也能收起输入层（下拉菜单打开时先由菜单自己处理）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      if (document.querySelector('.custom-select-popover')) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const discard = () => {
    if (pending.current) return;
    touched.current = true;
    setTitle(''); setDueDate(''); setCaseId(initialCase.current); setError(undefined);
    void draft.clearSaved();
  };

  const submit = async () => {
    if (pending.current) return;
    const value = title.trim();
    if (!value) { setError('请先写下要记的事。'); textareaRef.current?.focus(); return; }
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const saved = await draft.flush();
      if (!saved) throw new Error('draft-not-saved');
      const task = await window.lawyerWorkbench.tasks.createFromDraft({
        draftKey: QUICK_RECORD_DRAFT_KEY, draftId: saved.id,
        title: value, caseId: caseId || null, status: '待处理', priority: '普通', dueDate: dueDate || null,
        description: null, notes: null, sourceType: null, sourceId: null
      });
      // 成功后保持 pending/busy 直到输入层收起，避免“创建已返回、草稿清理中”的窗口里连续回车再建一条。
      await draft.clearSaved(true);
      onSaved(task, caseId ? (caseInfo?.id === caseId ? caseInfo.name : null) : null);
    } catch {
      pending.current = false;
      setBusy(false);
      setError('任务保存失败，已保留输入内容，请重试。');
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    // 中文输入法选词时 Enter 只确认候选词，不提交。
    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
    event.preventDefault();
    void submit();
  };

  const attribution = caseId
    ? (caseInfo?.id === caseId ? caseInfo.name : caseError ? '归属案件读取失败' : '正在读取归属案件…')
    : '未关联案件';
  const shortName = caseId && caseInfo?.id === caseId ? shortCaseName(caseInfo.name) : '';
  const saveLabel = busy ? '正在保存…' : shortName ? `保存到${shortName}` : caseId ? '保存到案件' : '保存任务';
  const showStored = title.trim().length > 0 && (draft.status === 'saved' || (draft.hasStored && draft.status === 'idle'));

  return createPortal(<div className="quick-record-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="quick-record-layer" role="dialog" aria-modal="true" aria-label="快捷记录任务" ref={dialogRef} tabIndex={-1}>
      <header className="quick-record-heading">
        <div><h2>快捷记录</h2><small>先记下来，归属案件可以写完再选。</small></div>
        <IconTooltipButton className="icon-button" label="收起快捷记录" onClick={close}><X size={18} /></IconTooltipButton>
      </header>
      <textarea ref={textareaRef} autoFocus aria-label="记录内容" className="quick-record-text" rows={3} maxLength={200}
        placeholder="先记下来，例如：周五前核对回单…" value={title} disabled={busy}
        onChange={(event) => apply({ title: event.target.value })}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={onKeyDown} />
      <div className="quick-record-meta">
        <DueSuggestion text={title} value={dueDate} onChange={(next) => apply({ dueDate: next })} disabled={busy} />
        {showStored && <span className="draft-status" role="status">草稿已暂存</span>}
        {draft.status === 'error' && <span className="draft-status error" role="alert">草稿暂存失败，请检查工作区写入权限。</span>}
      </div>
      <div className="quick-record-case">
        <span className="quick-record-label">归属案件</span>
        <CasePicker optional disabled={busy} label="归属案件" value={caseId} onChange={(next) => apply({ caseId: next })} />
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <footer className="quick-record-footer">
        <div className="quick-record-footer-side">
          {(title.trim() || draft.hasStored) && <button type="button" className="text-button" disabled={busy} onClick={discard}>舍弃草稿</button>}
          <span className="quick-record-attribution" role="status" data-case={caseId || 'none'}>归属：<strong>{attribution}</strong></span>
        </div>
        <div className="quick-record-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={close}>取消</button>
          <button type="button" className="primary-button" data-save disabled={busy} onClick={() => void submit()}>{saveLabel}</button>
        </div>
      </footer>
    </section>
  </div>, document.body);
}