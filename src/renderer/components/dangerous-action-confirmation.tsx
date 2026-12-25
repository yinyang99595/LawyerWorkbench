import { type ReactElement, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useFocusRestoreOnClose } from './use-focus-restore';
import { useModalFocusTrap } from './use-modal-focus-trap';

export type Recoverability = 'recoverable' | 'limited' | 'irreversible';

interface DangerousActionConfirmationProps {
  open: boolean;
  title: string;
  objectName: string;
  impact: string;
  recoverability: Recoverability;
  recoveryText: string;
  confirmLabel: string;
  onCancel(): void;
  onConfirm(): Promise<void>;
  onCompleted(): void;
}

export function DangerousActionConfirmation({ open, title, objectName, impact, recoverability, recoveryText, confirmLabel, onCancel, onConfirm, onCompleted }: DangerousActionConfirmationProps): ReactElement | null {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();
  const submitting = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  useFocusRestoreOnClose(open);
  useModalFocusTrap(dialogRef, open);

  useEffect(() => {
    if (open) { submitting.current = false; setWorking(false); setError(undefined); }
  }, [open]);
  useEffect(() => {
    if (!open || working) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !submitting.current) { event.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, working, onCancel]);

  if (!open) return null;
  const confirm = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setWorking(true); setError(undefined);
    try { await onConfirm(); submitting.current = false; setWorking(false); onCompleted(); }
    catch (reason) { submitting.current = false; setWorking(false); setError(reason instanceof Error && reason.message ? reason.message : '操作失败，请检查后重试。'); }
  };
  return <div className="dangerous-action-backdrop" role="presentation"><section className="dangerous-action-dialog" role="dialog" aria-modal="true" aria-labelledby="dangerous-action-title" ref={dialogRef} tabIndex={-1}><div className="dangerous-action-heading"><AlertTriangle size={20} aria-hidden="true" /><div><h2 id="dangerous-action-title">{title}</h2><strong>{objectName}</strong></div></div><p>{impact}</p><p className={`dangerous-action-recovery ${recoverability}`}>{recoveryText}</p>{error && <p className="form-error">{error}</p>}<div className="dangerous-action-actions"><button type="button" className="secondary-button" disabled={working} onClick={onCancel}>取消</button><button type="button" className="danger-button" disabled={working} onClick={() => void confirm()}>{working ? '正在处理…' : confirmLabel}</button></div></section></div>;
}
