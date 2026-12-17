import { useRef, useState, type FormEvent } from 'react';
import { CALENDAR_EVENT_TYPES, TASK_PRIORITIES } from '../../shared/tasks';
import { DOCUMENT_STATUSES, DOCUMENT_TYPES, type SelectedDocumentFile } from '../../shared/documents';
import { EVIDENCE_TYPES } from '../../shared/evidence';
import { CasePicker } from './case-picker';
import { DateShortcuts } from './date-shortcuts';
import type { QuickAction } from './quick-actions';
import { useDirtyRegistration, useDirtySnapshot } from './unsaved-changes-guard';

export type EntryType = Exclude<QuickAction, '案件' | '客户'>;
interface Props {
  kind: EntryType;
  initialCase: string;
  cancel(): void;
  done(): void;
}

function initialTime() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function QuickForm({ kind, initialCase, cancel, done }: Props) {
  const required = kind === '文书' || kind === '证据';
  const types = { 任务: TASK_PRIORITIES, 日程: CALENDAR_EVENT_TYPES, 证据: EVIDENCE_TYPES, 文书: DOCUMENT_TYPES }[kind];
  const [draft, setDraft] = useState(() => ({
    title: '', caseId: initialCase, date: kind === '日程' ? initialTime() : '',
    type: String(kind === '任务' ? '普通' : types[0]), status: '草稿',
    file: null as SelectedDocumentFile | null
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const { dirty, restoreBaseline, markClean } = useDirtySnapshot(draft);
  useDirtyRegistration({ id: 'quick-form', dirty, saving, getSaving: () => pending.current,
    onDiscard: () => setDraft(restoreBaseline()) });
  const update = (patch: Partial<typeof draft>) => {
    setDraft(current => ({ ...current, ...patch }));
    setMessage('');
    setErrors({});
  };
  const choose = async () => {
    try {
      const file = await window.lawyerWorkbench.documents.selectFile();
      if (file) update({ file, title: draft.title || file.originalFileName.replace(/\.[^.]+$/, '') });
    } catch { setErrors({ file: '文件选择失败，请重新选择。' }); }
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const more = (event.nativeEvent as SubmitEvent).submitter?.hasAttribute('data-more');
    const title = draft.title.trim();
    const { caseId, date, file } = draft;
    const issues: Record<string, string> = {};
    if (!title) issues.title = '请填写' + kind + '名称。';
    if (!caseId && required) issues.caseId = '请选择所属案件。';
    if (kind === '文书' && !file) issues.file = '请选择文书文件。';
    if (kind === '日程' && !Number.isFinite(Date.parse(date))) issues.date = '请选择开始时间。';
    setErrors(issues);
    if (Object.keys(issues).length) return;
    pending.current = true;
    setSaving(true);
    setMessage('');
    const api = window.lawyerWorkbench;
    try {
      if (kind === '任务') await api.tasks.create({ title, caseId: caseId || null, dueDate: date || null,
        priority: draft.type as typeof TASK_PRIORITIES[number], status: '待处理', description: null, notes: null });
      if (kind === '日程') await api.calendar.create({ title, caseId: caseId || null, startAt: new Date(date).toISOString(),
        eventType: draft.type as typeof CALENDAR_EVENT_TYPES[number], endAt: null, notes: null });
      if (kind === '证据') await api.evidence.create({ title, caseId, evidenceType: draft.type, obtainedDate: date || null,
        status: '待整理', authenticityStatus: '未审查', relevanceStatus: '未评价', admissibilityStatus: '未评价',
        source: null, description: null, notes: null });
      if (kind === '文书' && file) await api.documents.create({ title, caseId, documentType: draft.type,
        documentDate: date || null, uploadToken: file.uploadToken, status: draft.status as typeof DOCUMENT_STATUSES[number],
        description: null, notes: null });
    } catch {
      setErrors({ save: kind + '保存失败，已保留填写内容。请检查关联案件或文件后重试。' });
      return;
    } finally {
      pending.current = false;
      setSaving(false);
    }
    if (!more) { done(); return; }
    const next = { ...draft, title: '', file: null };
    setDraft(next);
    markClean(next);
    setMessage(kind + '已保存，可以继续新增。');
    requestAnimationFrame(() => titleInput.current?.focus());
  };
  const dateLabel = { 任务: '截止日期', 日程: '开始时间', 文书: '文书日期', 证据: '取得日期' }[kind];
  return <form className="case-form" onSubmit={submit} noValidate>
    <div className="form-heading"><h1>新建{kind}</h1>
      <div className="form-actions">
        <button type="button" className="secondary-button" data-cancel onClick={cancel}>取消</button>
        <button type="submit" className="primary-button" disabled={saving}>{saving ? '正在保存…' : '保存' + kind}</button>
        <button type="submit" className="secondary-button" data-more disabled={saving}>保存并继续新增</button>
      </div>
    </div>
    {message && <p role="status">{message}</p>}
    {errors.save && <p className="form-error" role="alert">{errors.save}</p>}
    <fieldset disabled={saving} className="quick-fields form-grid">
      <label className="field">{kind}名称
        <input ref={titleInput} autoFocus maxLength={200} value={draft.title} onChange={e => update({ title: e.target.value })} />
        {errors.title && <small className="field-error">{errors.title}</small>}
      </label>
      <div className="field">关联案件
        <CasePicker optional={!required} label="关联案件" value={draft.caseId} onChange={caseId => update({ caseId })} />
        {errors.caseId && <small className="field-error">{errors.caseId}</small>}
      </div>
      <label className="field">{kind === '任务' ? '优先级' : kind + '类型'}
        <select value={draft.type} onChange={e => update({ type: e.target.value })}>{types.map(type => <option key={type}>{type}</option>)}</select>
      </label>
      <div className="field">{dateLabel}
        <input aria-label={dateLabel} type={kind === '日程' ? 'datetime-local' : 'date'} value={draft.date} onChange={e => update({ date: e.target.value })} />
        <DateShortcuts onPick={day => update({ date: day + (kind === '日程' ? draft.date.slice(10) || 'T09:00' : '') })} />
        {errors.date && <small className="field-error">{errors.date}</small>}
      </div>
      {kind === '文书' && <>
        <div className="field"><button className="secondary-button" type="button" onClick={() => void choose()}>选择文书文件</button>
          {draft.file?.originalFileName}{errors.file && <small className="field-error">{errors.file}</small>}
        </div>
        <label className="field">文书状态<select value={draft.status} onChange={e => update({ status: e.target.value })}>
          {DOCUMENT_STATUSES.map(status => <option key={status}>{status}</option>)}</select></label>
      </>}
    </fieldset>
  </form>;
}
