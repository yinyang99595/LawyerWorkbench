/* eslint-disable react-refresh/only-export-components */
import { type ReactElement, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useFocusRestoreOnClose } from './use-focus-restore';
import { useModalFocusTrap } from './use-modal-focus-trap';
import type { WindowCloseState } from '../../shared/contracts';

interface RegistrationState {
  dirty: boolean;
  saving: boolean;
  getSaving?(): boolean;
  discard(): void;
}

interface Registration {
  id: string;
  getState(): RegistrationState;
}

interface UnsavedChangesContextValue {
  register(registration: Registration): () => void;
  /** 窗口关闭前等待草稿等短事务落盘；失败时阻止无提示关闭。 */
  registerCloseFlush(flush: () => Promise<void>): () => void;
  requestNavigation(navigate: () => void): void;
  notify(): void;
  /** 当前处于"待修改"或"保存中"的登记项数量,用于顶栏展示真实本地状态。 */
  dirtyCount: number;
  savingCount: number;
}

interface DirtyRegistrationOptions {
  id: string;
  dirty: boolean;
  saving: boolean;
  getSaving?(): boolean;
  onDiscard(): void;
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue>({
  register: () => () => undefined,
  registerCloseFlush: () => () => undefined,
  requestNavigation: (navigate) => navigate(),
  notify: () => undefined,
  dirtyCount: 0,
  savingCount: 0
});

function serialize(value: unknown): string {
  return JSON.stringify(value);
}

export function UnsavedChangesProvider({ children }: { children: ReactElement }): ReactElement {
  const registrations = useRef(new Map<string, Registration>());
  const closeFlushes = useRef(new Map<number, () => Promise<void>>());
  const nextFlushId = useRef(1);
  const [pendingNavigation, setPendingNavigation] = useState<(() => void) | undefined>();
  const [, setRevision] = useState(0);

  const registrationStates = useCallback(() => [...registrations.current.values()].map((registration) => registration.getState()), []);
  const dirtyStates = useCallback(() => registrationStates().filter((state) => state.dirty || state.saving), [registrationStates]);
  const closeState = useCallback((): WindowCloseState => {
    const states = registrationStates();
    if (states.some((state) => state.saving)) return 'saving';
    if (states.some((state) => state.dirty)) return 'dirty';
    return 'clean';
  }, [registrationStates]);
  const register = useCallback((registration: Registration) => {
    registrations.current.set(registration.id, registration);
    return () => registrations.current.delete(registration.id);
  }, []);
  const registerCloseFlush = useCallback((flush: () => Promise<void>) => {
    const id = nextFlushId.current++;
    closeFlushes.current.set(id, flush);
    return () => closeFlushes.current.delete(id);
  }, []);
  const requestNavigation = useCallback((navigate: () => void) => {
    if (dirtyStates().length === 0) {
      navigate();
      return;
    }
    setPendingNavigation(() => navigate);
  }, [dirtyStates]);
  const notify = useCallback(() => setRevision((revision) => revision + 1), []);
  const continueEditing = () => setPendingNavigation(undefined);
  const discardAndNavigate = () => {
    const states = dirtyStates();
    if (states.some((state) => state.saving)) return;
    states.forEach((state) => state.discard());
    const navigate = pendingNavigation;
    setPendingNavigation(undefined);
    navigate?.();
  };
  const saving = dirtyStates().some((state) => state.saving);

  useEffect(() => {
    const system = window.lawyerWorkbench?.system;
    if (!system?.onCloseRequested) return undefined;
    return system.onCloseRequested((request) => {
      const flushes = [...closeFlushes.current.values()];
      if (flushes.length === 0) {
        system.respondToClose(request.requestId, closeState());
        return;
      }
      void (async () => {
        let failed = false;
        await Promise.all(flushes.map((flush) => Promise.resolve().then(flush).catch(() => { failed = true; })));
        system.respondToClose(request.requestId, failed ? 'dirty' : closeState());
      })();
    });
  }, [closeState]);

  const dirtyCount = dirtyStates().filter((state) => state.dirty).length;
  const savingCount = dirtyStates().filter((state) => state.saving).length;
  return <UnsavedChangesContext.Provider value={{ register, registerCloseFlush, requestNavigation, notify, dirtyCount, savingCount }}>{children}<UnsavedChangesConfirmation open={Boolean(pendingNavigation)} saving={saving} onContinue={continueEditing} onDiscard={discardAndNavigate} /></UnsavedChangesContext.Provider>;
}

export function useUnsavedChangesNavigation(): UnsavedChangesContextValue {
  return useContext(UnsavedChangesContext);
}

/** 只读订阅本地未保存状态,用于顶栏状态指示。 */
export function useUnsavedChangesStatus(): { dirtyCount: number; savingCount: number } {
  const { dirtyCount, savingCount } = useContext(UnsavedChangesContext);
  return { dirtyCount, savingCount };
}

export function useDirtySnapshot<T>(value: T): { dirty: boolean; markClean(next: T): void; restoreBaseline(): T } {
  const baseline = useRef(serialize(value));
  const [, setRevision] = useState(0);
  const current = serialize(value);
  const markClean = useCallback((next: T) => {
    baseline.current = serialize(next);
    setRevision((revision) => revision + 1);
  }, []);
  const restoreBaseline = useCallback(() => JSON.parse(baseline.current) as T, []);
  return { dirty: current !== baseline.current, markClean, restoreBaseline };
}

export function useDirtyRegistration({ id, dirty, saving, getSaving, onDiscard }: DirtyRegistrationOptions): void {
  const { register, notify } = useUnsavedChangesNavigation();
  const latest = useRef<RegistrationState>({ dirty, saving, getSaving, discard: onDiscard });
  latest.current = { dirty, saving, getSaving, discard: onDiscard };
  useEffect(() => register({ id, getState: () => ({ ...latest.current, saving: latest.current.getSaving?.() ?? latest.current.saving }) }), [id, register]);
  useEffect(() => { notify(); }, [dirty, notify, saving]);
}

function UnsavedChangesConfirmation({ open, saving, onContinue, onDiscard }: { open: boolean; saving: boolean; onContinue(): void; onDiscard(): void }): ReactElement | null {
  useFocusRestoreOnClose(open);
  const dialogRef = useRef<HTMLElement>(null);
  useModalFocusTrap(dialogRef, open);
  if (!open) return null;
  return <div className="unsaved-changes-backdrop" role="presentation"><section className="unsaved-changes-dialog" role="dialog" aria-modal="true" aria-labelledby="unsaved-changes-title" ref={dialogRef} tabIndex={-1}><div className="unsaved-changes-heading"><AlertTriangle size={20} aria-hidden="true" /><div><h2 id="unsaved-changes-title">未保存的修改</h2><p>当前内容尚未保存，离开后这些修改将会丢失。</p></div></div>{saving && <p className="unsaved-changes-saving">正在保存,保存完成前不能放弃修改。</p>}<div className="unsaved-changes-actions"><button type="button" className="secondary-button" data-continue onClick={onContinue}>继续编辑</button><button type="button" className="danger-button" disabled={saving} onClick={onDiscard}>放弃修改</button></div></section></div>;
}
