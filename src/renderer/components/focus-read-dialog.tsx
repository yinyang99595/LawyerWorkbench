import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { DocumentRecord } from '../../shared/documents';
import { useFocusRestoreOnClose } from './use-focus-restore';
import { useModalFocusTrap } from './use-modal-focus-trap';

interface FocusReadDialogProps {
  document: DocumentRecord;
  caseId: string;
  onClose(): void;
}

type LoadState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; content: string };

export function FocusReadDialog({ document, caseId, onClose }: FocusReadDialogProps): ReactElement {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const scrollRef = useRef<HTMLElement>(null);
  const scrollTimer = useRef<number | undefined>(undefined);
  const dialogRef = useRef<HTMLElement>(null);
  useFocusRestoreOnClose();
  useModalFocusTrap(dialogRef);

  const load = useCallback(() => {
    setState({ kind: 'loading' });
    void window.lawyerWorkbench.documents.readContent(document.id).then(result => {
      setState({ kind: 'ready', content: result.content });
      void window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => {
        const memory = prefs.caseMemory[caseId];
        if (memory?.lastDocumentId === document.id && memory.lastDocumentScrollY && scrollRef.current) {
          requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = memory.lastDocumentScrollY ?? 0; });
        }
      }).catch(() => undefined);
    }).catch(error => {
      setState({ kind: 'error', message: error instanceof Error && error.message ? error.message : '文书内容加载失败，请重试。' });
    });
  }, [document.id, caseId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => () => { if (scrollTimer.current) window.clearTimeout(scrollTimer.current); }, []);

  const persistScroll = useCallback(() => {
    if (state.kind !== 'ready' || !scrollRef.current) return;
    const scrollY = Math.round(scrollRef.current.scrollTop);
    void (async () => {
      try {
        const prefs = await window.lawyerWorkbench.uiPrefs?.get?.();
        const existing = prefs?.caseMemory[caseId];
        await window.lawyerWorkbench.uiPrefs?.update?.({
          caseMemory: { [caseId]: { ...(existing ?? { tab: 'documents' as const }), lastDocumentId: document.id, lastDocumentScrollY: scrollY, updatedAt: new Date().toISOString() } }
        });
      } catch { /* 阅读位置为界面偏好,保存失败不影响阅读 */ }
    })();
  }, [state.kind, caseId, document.id]);

  const onScroll = () => {
    if (scrollTimer.current) window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(persistScroll, 400);
  };

  const close = () => { persistScroll(); onClose(); };

  return <div className="focus-read-backdrop" role="presentation">
    <section className="focus-read-dialog" role="dialog" aria-modal="true" aria-label={'专注阅读：' + document.title} ref={dialogRef} tabIndex={-1}>
      <header className="focus-read-heading">
        <div><h2>{document.title}</h2><small>{document.caseName} · {document.documentType} · {document.originalFileName}</small></div>
        <button type="button" className="icon-button" title="关闭专注阅读" aria-label="关闭专注阅读" onClick={close}><X size={18} /></button>
      </header>
      {state.kind === 'loading' && <p className="table-message">正在读取文书内容...</p>}
      {state.kind === 'error' && <div className="focus-read-error" role="alert"><p>{state.message}</p><button type="button" className="secondary-button" onClick={load}>重试</button></div>}
      {state.kind === 'ready' && <article className="focus-read-content" ref={scrollRef} onScroll={onScroll} tabIndex={0}><pre>{state.content}</pre></article>}
      <footer className="focus-read-footer"><small>只读视图 · 不修改原文件 · Esc 关闭</small></footer>
    </section>
  </div>;
}