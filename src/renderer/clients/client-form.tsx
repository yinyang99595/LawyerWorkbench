import { type FormEvent, type ReactElement, useEffect, useRef, useState } from 'react';
import { CLIENT_TYPES, clientCreateSchema, type ClientInput, type ClientRecord } from '../../shared/clients';
import { CustomSelect } from '../components/custom-select';
import { useDirtyRegistration, useDirtySnapshot } from '../components/unsaved-changes-guard';

interface Props { initialClient?: ClientRecord; onSave(input: ClientInput, more?: boolean): Promise<void>; onCancel(): void; }
type FormState = Record<keyof ClientInput, string>;
const toState = (client?: ClientRecord): FormState => ({ name: client?.name ?? '', clientType: client?.clientType ?? '个人', phone: client?.phone ?? '', email: client?.email ?? '', address: client?.address ?? '', notes: client?.notes ?? '' });

export function ClientForm({ initialClient, onSave, onCancel }: Props): ReactElement {
  const [values, setValues] = useState<FormState>(() => toState(initialClient)); const [errors, setErrors] = useState<Record<string, string>>({}); const [saving, setSaving] = useState(false); const [saveError, setSaveError] = useState<string>(); const savingRef = useRef(false);
  const { dirty, markClean, restoreBaseline } = useDirtySnapshot(values);
  const discard = () => { setValues(restoreBaseline()); setErrors({}); setSaveError(undefined); };
  useDirtyRegistration({ id: 'client-form', dirty, saving, getSaving: () => savingRef.current, onDiscard: discard });
  useEffect(() => { const next = toState(initialClient); setValues(next); markClean(next); }, [initialClient, markClean]);
  const update = (field: keyof FormState, value: string) => setValues((current) => ({ ...current, [field]: value }));
  const submit = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault();
    if (savingRef.current) return;
    const form = event.currentTarget;
    const more = !initialClient && (event.nativeEvent as SubmitEvent).submitter?.hasAttribute('data-more'); const parsed = clientCreateSchema.safeParse(values); if (!parsed.success) { setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]))); return; } setErrors({}); savingRef.current = true; setSaving(true); setSaveError(undefined); try { if (more) {
        await onSave(parsed.data, true);
        const next = toState();
        setValues(next); markClean(next);
        form.querySelector('input')?.focus();
        return;
      }
      await onSave(parsed.data); markClean(values); } catch { setSaveError('客户保存失败，请稍后重试。'); } finally { savingRef.current = false; setSaving(false); } };
  return <form className="case-form" onSubmit={submit} noValidate><div className="form-heading"><div><p className="eyebrow">客户管理</p><h1>{initialClient ? '编辑客户' : '新建客户'}</h1></div><div className="form-actions"><button className="secondary-button" type="button" data-cancel onClick={onCancel}>取消</button><button className="primary-button" type="submit" disabled={saving}>{saving ? '正在保存' : '保存客户'}</button>{!initialClient && <button type="submit" data-more disabled={saving} className="secondary-button">保存并继续新增</button>}</div></div>{saveError && <p className="form-error">{saveError}</p>}<section className="form-section"><h2>基本信息</h2><div className="form-grid"><Field label="客户名称" required error={errors.name}><input value={values.name} onChange={(event) => update('name', event.target.value)} maxLength={200} autoFocus /></Field><Field label="客户类型" required error={errors.clientType}><CustomSelect aria-label="客户类型" value={values.clientType} options={CLIENT_TYPES} invalid={Boolean(errors.clientType)} onChange={(clientType) => update('clientType', clientType)} /></Field><Field label="电话" error={errors.phone}><input value={values.phone} onChange={(event) => update('phone', event.target.value)} maxLength={40} /></Field><Field label="邮箱" error={errors.email}><input type="email" value={values.email} onChange={(event) => update('email', event.target.value)} maxLength={254} /></Field><Field label="地址" error={errors.address}><input value={values.address} onChange={(event) => update('address', event.target.value)} maxLength={500} /></Field></div></section><section className="form-section"><h2>备注</h2><textarea value={values.notes} onChange={(event) => update('notes', event.target.value)} maxLength={10000} rows={5} />{errors.notes && <p className="field-error">{errors.notes}</p>}</section></form>;
}
function Field({ label, required, error, children }: { label: string; required?: boolean; error?: string; children: ReactElement }): ReactElement { return <label className="field"><span>{label}{required && <b> *</b>}</span>{children}{error && <small className="field-error">{error}</small>}</label>; }
