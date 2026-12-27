import { type FormEvent, type ReactElement, useEffect, useRef, useState } from 'react';
import { CustomDatePicker } from '../components/custom-date-picker';
import { CustomSelect } from '../components/custom-select';
import { CASE_STATUSES, CASE_TYPES, caseCreateSchema, type CaseInput, type CaseRecord } from '../../shared/cases';
import type { ClientRecord } from '../../shared/clients';
import { useDirtyRegistration, useDirtySnapshot } from '../components/unsaved-changes-guard';

interface CaseFormProps {
  initialCase?: CaseRecord;
  onSave(input: CaseInput, more?: boolean): Promise<void>;
  onCancel(): void;
}

type FormState = Record<keyof CaseInput, string>;

function toFormState(record?: CaseRecord): FormState {
  return {
    caseName: record?.caseName ?? '',
    caseNumber: record?.caseNumber ?? '',
    caseType: record?.caseType ?? '民事',
    status: record?.status ?? '咨询',
    court: record?.court ?? '',
    judge: record?.judge ?? '',
    filingDate: record?.filingDate ?? '',
    hearingDate: record?.hearingDate ?? '',
    amount: record?.amount ?? '',
    description: record?.description ?? '',
    notes: record?.notes ?? '',
    primaryClientId: record?.primaryClientId ?? ''
  };
}

export function CaseForm({ initialCase, onSave, onCancel }: CaseFormProps): ReactElement {
  const [values, setValues] = useState<FormState>(() => toFormState(initialCase));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const savingRef = useRef(false);
  const { dirty, markClean, restoreBaseline } = useDirtySnapshot(values);
  const discard = () => { setValues(restoreBaseline()); setErrors({}); setSaveError(undefined); };
  useDirtyRegistration({ id: 'case-form', dirty, saving, getSaving: () => savingRef.current, onDiscard: discard });

  useEffect(() => { const next = toFormState(initialCase); setValues(next); markClean(next); }, [initialCase, markClean]);
  useEffect(() => {
    if (!window.lawyerWorkbench) return;
    void window.lawyerWorkbench.clients.list({ query: '', scope: 'active', sortBy: 'name', sortDirection: 'asc', limit: 100, offset: 0 }).then((result) => setClients(result.items));
  }, []);

  const update = (field: keyof FormState, value: string) => setValues((current) => ({ ...current, [field]: value }));
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingRef.current) return;
    const form = event.currentTarget;
    const more = !initialCase && (event.nativeEvent as SubmitEvent).submitter?.hasAttribute('data-more');
    const parsed = caseCreateSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
      return;
    }
    setErrors({});
    setSaveError(undefined);
    savingRef.current = true;
    setSaving(true);
    try {
      if (more) {
        await onSave(parsed.data, true);
        const next = toFormState();
        setValues(next); markClean(next);
        form.querySelector('input')?.focus();
        return;
      }
      await onSave(parsed.data);
      markClean(values);
    } catch {
      setSaveError('案件保存失败，请稍后重试。');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <form className="case-form" onSubmit={submit} noValidate>
      <div className="form-heading">
        <div><p className="eyebrow">案件管理</p><h1>{initialCase ? '编辑案件' : '新建案件'}</h1></div>
        <div className="form-actions"><button className="secondary-button" type="button" data-cancel onClick={onCancel}>取消</button><button className="primary-button" type="submit" disabled={saving}>{saving ? '正在保存' : '保存案件'}</button>{!initialCase && <button type="submit" data-more disabled={saving} className="secondary-button">保存并继续新增</button>}</div>
      </div>
      {saveError && <p className="form-error" role="alert">{saveError}</p>}
      <section className="form-section">
        <h2>基本信息</h2>
        <div className="form-grid">
          <Field label="案件名称" error={errors.caseName} required><input value={values.caseName} onChange={(event) => update('caseName', event.target.value)} maxLength={200} autoFocus /></Field>
          <Field label="案件编号" error={errors.caseNumber}><input value={values.caseNumber} onChange={(event) => update('caseNumber', event.target.value)} maxLength={100} /></Field>
          <Field label="案件类型" error={errors.caseType} required><CustomSelect aria-label="案件类型" value={values.caseType} options={CASE_TYPES} invalid={Boolean(errors.caseType)} onChange={(caseType) => update('caseType', caseType)} /></Field>
          <Field label="案件状态" error={errors.status} required><CustomSelect aria-label="案件状态" value={values.status} options={CASE_STATUSES} invalid={Boolean(errors.status)} onChange={(status) => update('status', status)} /></Field>
          <Field label="法院" error={errors.court}><input value={values.court} onChange={(event) => update('court', event.target.value)} maxLength={200} /></Field>
          <Field label="承办法官" error={errors.judge}><input value={values.judge} onChange={(event) => update('judge', event.target.value)} maxLength={100} /></Field>
          <Field label="立案日期" error={errors.filingDate}><CustomDatePicker aria-label="立案日期" value={values.filingDate} invalid={Boolean(errors.filingDate)} onChange={(value) => update('filingDate', value)} /></Field>
          <Field label="开庭日期" error={errors.hearingDate}><CustomDatePicker aria-label="开庭日期" value={values.hearingDate} invalid={Boolean(errors.hearingDate)} onChange={(value) => update('hearingDate', value)} /></Field>
          <Field label="涉案金额" error={errors.amount}><input inputMode="decimal" value={values.amount} onChange={(event) => update('amount', event.target.value)} placeholder="例如 125000.00" /></Field>
          <Field label="委托客户" error={errors.primaryClientId}><CustomSelect aria-label="委托客户" value={values.primaryClientId} invalid={Boolean(errors.primaryClientId)} onChange={(primaryClientId) => update('primaryClientId', primaryClientId)} options={[{ value: '', label: '暂不关联客户' }, ...clients.map((client) => ({ value: client.id, label: `${client.name}（${client.clientType}）` }))]} /></Field>
        </div>
      </section>
      <section className="form-section">
        <h2>案件描述</h2>
        <textarea value={values.description} onChange={(event) => update('description', event.target.value)} maxLength={10000} rows={5} />
        {errors.description && <p className="field-error">{errors.description}</p>}
      </section>
      <section className="form-section">
        <h2>备注</h2>
        <textarea value={values.notes} onChange={(event) => update('notes', event.target.value)} maxLength={10000} rows={4} />
        {errors.notes && <p className="field-error">{errors.notes}</p>}
      </section>
    </form>
  );
}

function Field({ label, error, required, children }: { label: string; error?: string; required?: boolean; children: ReactElement }): ReactElement {
  return <label className="field"><span>{label}{required && <b> *</b>}</span>{children}{error && <small className="field-error">{error}</small>}</label>;
}
