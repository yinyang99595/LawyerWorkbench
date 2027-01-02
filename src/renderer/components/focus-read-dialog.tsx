import { type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NotebookPen, X } from 'lucide-react';
import type { DocumentRecord } from '../../shared/documents';
import type { TaskRecord } from '../../shared/tasks';
import type { CaseMemoryEntry } from '../../shared/ui-preferences';
import { enqueueCaseMemoryUpdate } from '../cases/case-memory';
import { QuickRecordLayer } from '../tasks/quick-record-layer';
import { shortCaseName } from '../tasks/task-drafts';
import { useFocusRestoreOnClose } from './use-focus-restore';
import { useModalFocusTrap } from './use-modal-focus-trap';
import { findHighlightExcerptRange } from './focus-read-highlight';
import { IconTooltipButton } from './icon-tooltip';

interface FocusReadDialogProps {
  document: DocumentRecord;
  caseId: string;
  onClose(): void;
  /** 来自 AI 小助理的来源片段：在原文中查找并高亮定位。 */
  highlightExcerpt?: string;
  highlightKey?: string;
  /** 来源回看打开阅读器时不覆盖该案原有阅读位置与“正在阅读”状态。 */
  persistReadingState?: boolean;
  /** 顶部“返回刚才的回答”入口，不重新请求 AI。 */
  onReturnToAnswer?: () => void;
}

type LoadState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; content: string };

export function FocusReadDialog({
  document,
  caseId,
  onClose,
  highlightExcerpt,
  highlightKey,
  persistReadingState = true,
  onReturnToAnswer
}: FocusReadDialogProps): ReactElement {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [quickOpen, setQuickOpen] = useState(false);
  const [notice, setNotice] = useState<string>();
  const scrollRef = useRef<HTMLElement>(null);
  const scrollBeforeQuick = useRef(0);
  const restoreAfterQuick = useRef(false);
  const quickOpenRef = useRef(false);
  quickOpenRef.current = quickOpen;
  const scrollTimer = useRef<number | undefined>(undefined);
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<(() => void) | undefined>(undefined);
  useFocusRestoreOnClose();
  useModalFocusTrap(dialogRef);

  const load = useCallback(() => {
    setState({ kind: 'loading' });
    void window.lawyerWorkbench.documents.readContent(document.id).then(result => {
      setState({ kind: 'ready', content: result.content });
      if (highlightExcerpt) return;
      void window.lawyerWorkbench.uiPrefs?.get?.().then(prefs => {
        const memory = prefs.caseMemory[caseId];
        if (memory?.lastDocumentId === document.id && memory.lastDocumentScrollY && scrollRef.current && persistReadingState) {
          requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = memory.lastDocumentScrollY ?? 0; });
        }
      }).catch(() => undefined);
    }).catch(error => {
      setState({ kind: 'error', message: error instanceof Error && error.message ? error.message : '文书内容加载失败，请重试。' });
    });
  }, [document.id, caseId, highlightExcerpt, persistReadingState]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (quickOpenRef.current || window.document.querySelector('.quick-record-backdrop')) return;
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); closeRef.current?.(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => () => { if (scrollTimer.current) window.clearTimeout(scrollTimer.current); }, []);

  const persistScroll = useCallback((open: boolean) => {
    if (!persistReadingState) return;
    const scrollY = state.kind === 'ready' && scrollRef.current ? Math.round(scrollRef.current.scrollTop) : undefined;
    void enqueueCaseMemoryUpdate(caseId, (existing) => {
      const sameDocument = existing?.lastDocumentId === document.id;
      const nextScroll = scrollY ?? (sameDocument ? existing?.lastDocumentScrollY : undefined);
      const next: CaseMemoryEntry = { ...(existing ?? { tab: 'documents' as const }), lastDocumentId: document.id, readerOpen: open, updatedAt: new Date().toISOString() };
      if (nextScroll === undefined) delete next.lastDocumentScrollY;
      else next.lastDocumentScrollY = nextScroll;
      return next;
    });
  }, [state.kind, caseId, document.id, persistReadingState]);

  // 打开阅读视图即记为“正在阅读”，应用重启或切换案件后续办时据此重新回到这一页。
  // 只在挂载时写一次：内容加载完成后不要用尚未恢复的 scrollTop=0 覆盖已保存的阅读位置。
  const markedOpen = useRef(false);
  useEffect(() => {
    if (markedOpen.current || !persistReadingState) return;
    markedOpen.current = true;
    persistScroll(true);
  }, [persistScroll, persistReadingState]);

  const onScroll = () => {
    if (!persistReadingState) return;
    if (scrollTimer.current) window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => persistScroll(true), 400);
  };

  const highlightRange = useMemo(() => {
    if (state.kind !== 'ready' || !highlightExcerpt) return null;
    return findHighlightExcerptRange(state.content, highlightExcerpt);
  }, [state, highlightExcerpt]);

  useEffect(() => {
    if (state.kind !== 'ready' || !highlightExcerpt) return;
    requestAnimationFrame(() => {
      scrollRef.current?.querySelector<HTMLElement>('mark.assistant-source-highlight')?.scrollIntoView?.({ block: 'center' });
    });
  }, [state.kind, highlightExcerpt, highlightKey, document.id]);

  const close = () => { persistScroll(false); onClose(); };
  closeRef.current = close;

  const handleReturn = () => {
    if (persistReadingState) persistScroll(false);
    if (onReturnToAnswer) onReturnToAnswer();
    else onClose();
  };

  const openQuickRecord = () => {
    scrollBeforeQuick.current = scrollRef.current?.scrollTop ?? 0;
    setNotice(undefined);
    setQuickOpen(true);
  };

  const finishQuickRecord = (saved?: { task: TaskRecord; caseName: string | null }) => {
    // 收起输入层并等它完成卸载（解除背景 inert）后，在提交后的 effect 中统一还原滚动位置与正文焦点。
    restoreAfterQuick.current = true;
    setQuickOpen(false);
    if (saved) {
      const label = saved.caseName ? shortCaseName(saved.caseName) : '所选案件';
      setNotice(`已保存到${label}，阅读位置保持不变`);
    }
  };

  useEffect(() => {
    if (quickOpen || !restoreAfterQuick.current) return;
    restoreAfterQuick.current = false;
    const content = scrollRef.current;
    if (!content) return;
    content.scrollTop = scrollBeforeQuick.current;
    content.focus();
  }, [quickOpen]);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (quickOpenRef.current || state.kind !== 'ready') return;
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    if (!['PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) return;
    const content = scrollRef.current;
    if (!content) return;
    event.preventDefault();
    const page = Math.max(120, Math.round((content.clientHeight || 480) * 0.85));
    if (event.key === 'PageDown') content.scrollTop += page;
    else if (event.key === 'PageUp') content.scrollTop -= page;
    else if (event.key === 'Home') content.scrollTop = 0;
    else content.scrollTop = content.scrollHeight;
    onScroll();
  };

  return <div className="focus-read-backdrop" role="presentation">
    <section className="focus-read-dialog" role="dialog" aria-modal="true" aria-label={'专注阅读：' + document.title} ref={dialogRef} tabIndex={-1} onKeyDown={onDialogKeyDown}>
      <header className="focus-read-heading">
        <div><h2>{document.title}</h2><small>{document.caseName} · {document.documentType} · {document.originalFileName}</small></div>
        <div className="focus-read-actions">
          {onReturnToAnswer && <button type="button" className="secondary-button focus-read-return" onClick={handleReturn}>返回刚才的回答</button>}
          <button type="button" className="secondary-button" disabled={state.kind !== 'ready'} onClick={openQuickRecord}><NotebookPen size={15} aria-hidden="true" /> 快捷记录</button>
          <IconTooltipButton className="icon-button" label="关闭专注阅读" onClick={close}><X size={18} /></IconTooltipButton>
        </div>
      </header>
      {state.kind === 'loading' && <p className="table-message">正在读取文书内容...</p>}
      {state.kind === 'error' && <div className="focus-read-error" role="alert"><p>{state.message}</p><button type="button" className="secondary-button" onClick={load}>重试</button></div>}
      {state.kind === 'ready' && <article className="focus-read-content" ref={scrollRef} onScroll={onScroll} tabIndex={0}><pre>{highlightRange && highlightExcerpt
        ? <>{state.content.slice(0, highlightRange.start)}<mark className="assistant-source-highlight">{state.content.slice(highlightRange.start, highlightRange.end)}</mark>{state.content.slice(highlightRange.end)}</>
        : state.content}</pre></article>}
      <footer className="focus-read-footer">
        <small>{notice ? <span className="focus-read-notice" role="status">{notice}</span> : highlightExcerpt ? (highlightRange ? '已定位到来源片段 · 只读原文 · 可返回刚才的回答' : '未能在原文中精确定位片段，已打开原文供人工核对 · 可返回刚才的回答') : '只读视图 · 不修改原文件 · 可随时快捷记录'}</small>
        <small>Esc 关闭</small>
      </footer>
    </section>
    {quickOpen && <QuickRecordLayer initialCaseId={caseId}
      onClose={() => finishQuickRecord()}
      onSaved={(task, caseName) => finishQuickRecord({ task, caseName })} />}
  </div>;
}