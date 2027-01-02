import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { ArrowDown, Check, Copy, Send, Sparkles, Square, X } from 'lucide-react';
import { IconTooltipButton } from '../components/icon-tooltip';
import {
  ASSISTANT_DISCLAIMER,
  type AssistantHistory,
  type AssistantMessageView,
  type AssistantOptions,
  type AssistantRequest,
  type AssistantScope,
  type AssistantSource
} from '../../shared/assistant';
import { SEARCH_SOURCE_LABELS } from '../../shared/search';
import { CustomSelect } from '../components/custom-select';
import { scrollBehavior } from '../components/motion';
import { CitationTrigger, type CitationCardData } from '../components/citation-card';

const MIN_WIDTH = 360;
const MAX_WIDTH = 720;
const STORAGE_KEY = 'plw-assistant-drawer-width';
const DEFAULT_WIDTH = 440;
const FOLLOW_BOTTOM_THRESHOLD = 32;
const COPY_FEEDBACK_MS = 1800;

export type AssistantRunPhase = 'idle' | 'generating' | 'completed' | 'failed' | 'stopped';

export interface AssistantRunStatus {
  phase: AssistantRunPhase;
  requestId?: string;
}

interface AssistantDrawerProps {
  open: boolean;
  onClose(): void;
  currentCase: { id: string; caseName: string } | null;
  onOpenSource(source: AssistantSource, messageId: string): void;
  onReturnToAnswer?(): void;
  returnTick: number;
  readerOpen?: boolean;
  onOpenSettings(): void;
  onOpenRules?(): void;
  onStatusChange?(status: AssistantRunStatus): void;
}

interface StreamingState {
  requestId: string;
  stage: string;
  text: string;
}

function createRequestId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function clampWidth(value: number): number {
  const viewport = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const upper = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, viewport - 320));
  return Math.max(MIN_WIDTH, Math.min(upper, Math.round(value)));
}

function readStoredWidth(): number {
  try {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(stored) && stored >= MIN_WIDTH) return clampWidth(stored);
  } catch { /* 本地存储不可用时使用默认宽度。 */ }
  return clampWidth(DEFAULT_WIDTH);
}

function shortCaseName(value: string): string {
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact.length > 14 ? `${compact.slice(0, 14)}…` : compact;
}

function readMessage(reason: unknown, fallback: string): string {
  if (reason instanceof Error && reason.message) {
    const cleaned = reason.message.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '').trim();
    if (cleaned) return cleaned;
  }
  return fallback;
}

function makeTempUserMessage(query: string, requestId: string, assistant?: AssistantMessageView): AssistantMessageView {
  return {
    id: `pending-user-${requestId}`,
    threadId: assistant?.threadId ?? '',
    role: 'user',
    content: query,
    status: 'complete',
    mode: 'deepseek',
    sources: [],
    citedNumbers: [],
    invalidNumbers: [],
    unverifiedCount: 0,
    createdAt: new Date().toISOString()
  };
}

function sourceTitle(source: AssistantSource): string {
  const label = SEARCH_SOURCE_LABELS[source.sourceType] ?? source.sourceType;
  const casePart = source.caseName ? `（${source.caseName}）` : '';
  return `${label}《${source.title}》${casePart} · ${source.locator}`;
}

function formatCopyText(message: AssistantMessageView): string {
  const lines: string[] = [];
  lines.push(message.mode === 'local' ? '本地查询结果 · 未调用 AI 服务' : ASSISTANT_DISCLAIMER);
  lines.push('');
  lines.push(message.content);
  if (message.sources.length > 0) {
    lines.push('', '【本次发送来源】');
    for (const source of message.sources) lines.push(`[S${source.number}] ${sourceTitle(source)}`);
  }
  return lines.join('\n');
}

function fallbackCopy(text: string): void {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    if (!document.execCommand('copy')) throw new Error('copy-failed');
  } finally {
    textarea.remove();
  }
}

export function AssistantDrawer({
  open,
  onClose,
  currentCase,
  onOpenSource,
  onReturnToAnswer,
  returnTick,
  readerOpen = false,
  onOpenSettings,
  onOpenRules,
  onStatusChange
}: AssistantDrawerProps): ReactElement | null {
  const [scope, setScope] = useState<AssistantScope>(() => currentCase ? 'case' : 'workspace');
  const manualScopeRef = useRef(false);
  const wasOpenRef = useRef(false);
  const effectiveScope: AssistantScope = currentCase ? scope : 'workspace';
  const currentCaseId = currentCase?.id;
  const historyCaseId = effectiveScope === 'case' ? currentCaseId ?? null : null;

  const [width, setWidth] = useState(readStoredWidth);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [options, setOptions] = useState<AssistantOptions>();
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [optionsError, setOptionsError] = useState<string>();
  const [rebuilding, setRebuilding] = useState(false);
  const [indexNotice, setIndexNotice] = useState<string>();
  const [model, setModel] = useState('');
  const [selectedDocuments, setSelectedDocuments] = useState<string[]>([]);
  const [selectedEvidence, setSelectedEvidence] = useState<string[]>([]);
  const [messages, setMessages] = useState<AssistantMessageView[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [canStop, setCanStop] = useState(false);
  const [preparingMessage, setPreparingMessage] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const [stopped, setStopped] = useState<string>();
  const [streaming, setStreaming] = useState<StreamingState>();
  const [pendingUserQuery, setPendingUserQuery] = useState<string>();
  const [copiedIds, setCopiedIds] = useState<Set<string>>(() => new Set());
  const [returnMessageId, setReturnMessageId] = useState<string>();
  const [returnVisible, setReturnVisible] = useState(false);
  const [following, setFollowing] = useState(true);
  const [hasNewContent, setHasNewContent] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [citationResetKey, setCitationResetKey] = useState(0);

  const drawerRef = useRef<HTMLElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(false);
  const activeRequestIdRef = useRef<string | undefined>(undefined);
  const pendingUserQueryRef = useRef<string | undefined>(undefined);
  const streamBufferRef = useRef<{ stage: string; text: string } | null>(null);
  const optionsSeq = useRef(0);
  const historySeq = useRef(0);
  const providerLabelRef = useRef('AI 服务');
  providerLabelRef.current = options?.providerLabel ?? 'AI 服务';
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const followingRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const scrollFrameRef = useRef<number | undefined>(undefined);
  const copyTimersRef = useRef<Map<string, number>>(new Map());

  const reportStatus = useCallback((status: AssistantRunStatus) => {
    onStatusChangeRef.current?.(status);
  }, []);

  const clearCopyTimer = useCallback((id: string) => {
    const timer = copyTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      copyTimersRef.current.delete(id);
    }
  }, []);

  const clearCopyState = useCallback(() => {
    for (const timer of copyTimersRef.current.values()) window.clearTimeout(timer);
    copyTimersRef.current.clear();
    setCopiedIds(new Set());
  }, []);

  const clearCopied = useCallback((id: string) => {
    clearCopyTimer(id);
    setCopiedIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, [clearCopyTimer]);

  useEffect(() => () => {
    for (const timer of copyTimersRef.current.values()) window.clearTimeout(timer);
    copyTimersRef.current.clear();
  }, []);

  // 打开抽屉时默认落到当前案件；打开期间因点击来源而切换案件时，不擅自重置用户正在使用的全工作台作用域。
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) {
      if (!currentCaseId) setScope('workspace');
      return;
    }
    wasOpenRef.current = true;
    manualScopeRef.current = false;
    setScope(currentCaseId ? 'case' : 'workspace');
  }, [open, currentCaseId]);

  useEffect(() => {
    if (open) return;
    textareaRef.current?.blur();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setOptions(undefined);
    setOptionsError(undefined);
    const seq = ++optionsSeq.current;
    setLoadingOptions(true);
    void window.lawyerWorkbench.assistant.options({ caseId: currentCaseId ?? null }).then((next) => {
      if (seq !== optionsSeq.current) return;
      setOptions(next);
      setModel((current) => next.models.some((item) => item.value === current) ? current : next.defaultModel);
      setSelectedDocuments((current) => current.filter((id) => next.documents.some((doc) => doc.id === id && doc.readable)));
      setSelectedEvidence((current) => current.filter((id) => next.evidence.some((item) => item.id === id)));
    }).catch((reason) => {
      if (seq !== optionsSeq.current) return;
      setOptionsError(readMessage(reason, '小助理配置或材料列表加载失败，请稍后重试。'));
    }).finally(() => {
      if (seq === optionsSeq.current) setLoadingOptions(false);
    });
    return () => { optionsSeq.current += 1; };
  }, [open, currentCaseId]);

  useEffect(() => {
    if (!open) return;
    if (busyRef.current) return;
    const seq = ++historySeq.current;
    setLoadingHistory(true);
    setHistoryError(undefined);
    void window.lawyerWorkbench.assistant.history({
      scope: effectiveScope,
      caseId: historyCaseId
    }).then((history: AssistantHistory) => {
      if (seq !== historySeq.current) return;
      setMessages(history.messages);
      setReturnVisible(false);
      setCitationResetKey((value) => value + 1);
    }).catch((reason) => {
      if (seq !== historySeq.current) return;
      setHistoryError(readMessage(reason, '历史对话读取失败，仍可继续提问。'));
    }).finally(() => {
      if (seq === historySeq.current) setLoadingHistory(false);
    });
    return () => { historySeq.current += 1; };
  }, [open, effectiveScope, historyCaseId]);

  useEffect(() => {
    if (!open || busy) return;
    textareaRef.current?.focus();
  }, [open, busy, effectiveScope, currentCase?.id]);

  const scheduleScrollToBottom = useCallback(() => {
    if (scrollFrameRef.current !== undefined) return;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = undefined;
      const container = messagesRef.current;
      if (!container) return;
      programmaticScrollRef.current = true;
      container.scrollTop = container.scrollHeight;
      window.requestAnimationFrame(() => { programmaticScrollRef.current = false; });
    });
  }, []);

  useEffect(() => () => {
    if (scrollFrameRef.current !== undefined) window.cancelAnimationFrame(scrollFrameRef.current);
  }, []);

  const scrollToMessage = useCallback((messageId: string | undefined) => {
    if (!messageId) return;
    const root = drawerRef.current;
    if (!root) return;
    const target = Array.from(root.querySelectorAll<HTMLElement>('[data-assistant-message-id]')).find((item) => item.dataset.assistantMessageId === messageId);
    target?.scrollIntoView?.({ block: 'start', behavior: scrollBehavior() });
  }, []);

  const onMessagesScroll = useCallback(() => {
    const container = messagesRef.current;
    if (!container) return;
    // 程序滚动（自动跟随/点击查看末尾）不能把用户主动上滚后的 follow 状态误设回 true。
    if (programmaticScrollRef.current) {
      programmaticScrollRef.current = false;
      return;
    }
    const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    const nearBottom = distanceToBottom <= FOLLOW_BOTTOM_THRESHOLD;
    followingRef.current = nearBottom;
    setFollowing(nearBottom);
    if (nearBottom) setHasNewContent(false);
    else if (scrollFrameRef.current !== undefined) {
      window.cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = undefined;
    }
  }, []);

  const jumpToLatest = useCallback(() => {
    followingRef.current = true;
    setFollowing(true);
    setHasNewContent(false);
    const container = messagesRef.current;
    if (!container) return;
    programmaticScrollRef.current = true;
    container.scrollTop = container.scrollHeight;
    window.requestAnimationFrame(() => { programmaticScrollRef.current = false; });
  }, []);

  const returnToAnswer = useCallback(() => {
    onReturnToAnswer?.();
    setReturnVisible(false);
    scrollToMessage(returnMessageId);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, [onReturnToAnswer, returnMessageId, scrollToMessage]);

  useEffect(() => {
    if (returnTick <= 0) return;
    setReturnVisible(false);
    const targetId = returnMessageId ?? [...messages].reverse().find((message) => message.role === 'assistant')?.id;
    window.setTimeout(() => scrollToMessage(targetId), 0);
  }, [returnTick, returnMessageId, messages, scrollToMessage]);

  // 每次打开抽屉恢复“跟随底部”，避免收起前的滚动状态影响重新打开后的定位。
  useEffect(() => {
    if (!open) return;
    followingRef.current = true;
    setFollowing(true);
    setHasNewContent(false);
  }, [open]);

  // 只有仍处于跟随状态才合并到 requestAnimationFrame 自动滚底；用户上滚后仅提示有新内容。
  useEffect(() => {
    if (!open) return;
    if (followingRef.current) {
      scheduleScrollToBottom();
      return;
    }
    setHasNewContent(true);
  }, [open, messages, pendingUserQuery, streaming?.text, streaming?.stage, scheduleScrollToBottom]);

  // 流式事件只影响当前抽屉与当前请求，完成/取消/失败时同步收起状态。
  useEffect(() => {
    if (!window.lawyerWorkbench?.assistant?.onEvent) return undefined;
    return window.lawyerWorkbench.assistant.onEvent((event) => {
      if (event.requestId !== activeRequestIdRef.current) return;
      if (event.type === 'status') {
        // 主进程可能先发流式事件、后返回 started；先缓冲，收到 started 后再一起呈现。
        const buffer = streamBufferRef.current ?? { stage: `正在连接 ${providerLabelRef.current}…`, text: '' };
        buffer.stage = event.message;
        streamBufferRef.current = buffer;
        setStreaming((current) => current ? { ...current, stage: event.message } : current);
        setAnnouncement(event.message || '正在生成…');
        return;
      }
      if (event.type === 'delta') {
        const buffer = streamBufferRef.current ?? { stage: `正在连接 ${providerLabelRef.current}…`, text: '' };
        buffer.text += event.text;
        streamBufferRef.current = buffer;
        setStreaming((current) => current ? { ...current, text: current.text + event.text } : current);
        return;
      }
      const requestId = event.requestId;
      if (event.type === 'complete' || event.type === 'cancelled') {
        const pendingQuery = pendingUserQueryRef.current;
        pendingUserQueryRef.current = undefined;
        streamBufferRef.current = null;
        setPendingUserQuery(undefined);
        setStreaming(undefined);
        setPreparingMessage(undefined);
        setMessages((current) => pendingQuery
          ? [...current, makeTempUserMessage(pendingQuery, requestId, event.message), event.message]
          : [...current, event.message]);
        activeRequestIdRef.current = undefined;
        setCanStop(false);
        busyRef.current = false;
        setBusy(false);
        setStopping(false);
        if (event.type === 'complete') {
          setQuery('');
          setError(undefined);
          setStopped(undefined);
          setAnnouncement('AI 回答已生成。');
          reportStatus({ phase: 'completed', requestId });
        } else {
          setError(undefined);
          setStopped('已停止生成，问题、模型与材料选择已保留。');
          setAnnouncement('已停止生成。');
          reportStatus({ phase: 'stopped', requestId });
        }
        return;
      }
      if (event.type === 'error') {
        const pendingQuery = pendingUserQueryRef.current;
        pendingUserQueryRef.current = undefined;
        streamBufferRef.current = null;
        setPendingUserQuery(undefined);
        setStreaming(undefined);
        setPreparingMessage(undefined);
        if (pendingQuery) {
          setMessages((current) => [...current, makeTempUserMessage(pendingQuery, requestId)]);
        }
        activeRequestIdRef.current = undefined;
        setCanStop(false);
        busyRef.current = false;
        setBusy(false);
        setStopping(false);
        setStopped(undefined);
        setError(`${event.message} 当前问题、模型与材料选择已保留。`);
        setAnnouncement('AI 回答生成失败。');
        reportStatus({ phase: 'failed', requestId });
      }
    });
  }, [reportStatus]);

  // 调整抽屉宽度：支持鼠标/触控拖动与键盘方向键。
  useEffect(() => {
    if (!dragging) return undefined;
    const onPointerMove = (event: PointerEvent) => {
      const start = dragRef.current;
      if (!start) return;
      const next = clampWidth(start.startWidth + (start.startX - event.clientX));
      setWidth(next);
    };
    const onPointerUp = () => {
      dragRef.current = null;
      setDragging(false);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [dragging]);

  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_KEY, String(width)); } catch { /* 忽略存储限制。 */ }
  }, [width]);

  useEffect(() => {
    const onResize = () => setWidth((current) => clampWidth(current));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragRef.current = { startX: event.clientX, startWidth: width };
    setDragging(true);
  };

  const changeScope = (next: AssistantScope) => {
    if (busyRef.current || next === effectiveScope) return;
    manualScopeRef.current = true;
    setScope(next);
    setSelectedDocuments([]);
    setSelectedEvidence([]);
    setMessages([]);
    setError(undefined);
    setStopped(undefined);
    setHistoryError(undefined);
    setReturnVisible(false);
    setReturnMessageId(undefined);
    clearCopyState();
    setHasNewContent(false);
  };

  const changeModel = (next: string) => {
    if (busyRef.current) return;
    setModel(next);
    setError(undefined);
    setStopped(undefined);
  };

  const toggleDocument = (id: string, checked: boolean) => {
    if (busyRef.current) return;
    setSelectedDocuments((current) => checked ? [...new Set([...current, id])] : current.filter((item) => item !== id));
    setError(undefined);
    setStopped(undefined);
  };

  const toggleEvidence = (id: string, checked: boolean) => {
    if (busyRef.current) return;
    setSelectedEvidence((current) => checked ? [...new Set([...current, id])] : current.filter((item) => item !== id));
    setError(undefined);
    setStopped(undefined);
  };

  const stop = () => {
    const requestId = activeRequestIdRef.current;
    if (!requestId || !canStop || stopping) return;
    setStopping(true);
    void window.lawyerWorkbench.assistant.cancel({ requestId }).catch(() => {
      setStopping(false);
      setError('停止请求未送达，请稍后重试。');
    });
  };

  const startRequest = async (input: AssistantRequest): Promise<void> => {
    const requestId = createRequestId();
    activeRequestIdRef.current = requestId;
    pendingUserQueryRef.current = input.query;
    streamBufferRef.current = null;
    setCanStop(false);
    setError(undefined);
    setStopped(undefined);
    setAnnouncement('正在生成…');
    reportStatus({ phase: 'generating', requestId });
    try {
      const result = await window.lawyerWorkbench.assistant.send({
        scope: input.scope,
        caseId: input.caseId,
        query: input.query,
        model: input.model,
        selectedDocumentIds: input.selectedDocumentIds,
        selectedEvidenceIds: input.selectedEvidenceIds,
        requestId
      });
      // 旧请求的迟到结果不能覆盖新请求的状态。
      if (activeRequestIdRef.current !== requestId) return;
      setPreparingMessage(undefined);
      if (result.kind === 'error') {
        activeRequestIdRef.current = undefined;
        pendingUserQueryRef.current = undefined;
        streamBufferRef.current = null;
        setCanStop(false);
        setPendingUserQuery(undefined);
        setStreaming(undefined);
        busyRef.current = false;
        setBusy(false);
        setStopping(false);
        setError(`${result.message} 当前问题、模型与材料选择已保留。`);
        setAnnouncement('AI 回答生成失败。');
        reportStatus({ phase: 'failed', requestId });
        return;
      }
      if (result.kind === 'completed') {
        activeRequestIdRef.current = undefined;
        pendingUserQueryRef.current = undefined;
        streamBufferRef.current = null;
        setCanStop(false);
        busyRef.current = false;
        setBusy(false);
        setStopping(false);
        setMessages((current) => [...current, makeTempUserMessage(input.query, requestId, result.message), result.message]);
        setQuery('');
        setStopped(undefined);
        setAnnouncement('AI 回答已生成。');
        reportStatus({ phase: 'completed', requestId });
        return;
      }
      // kind === 'started'：若流式事件已经完成，就不再切换按钮；否则补齐缓冲的流式内容。
      if (activeRequestIdRef.current === requestId) {
        const buffered = streamBufferRef.current as { stage: string; text: string } | null;
        streamBufferRef.current = null;
        setPendingUserQuery(input.query);
        setStreaming({ requestId, stage: buffered?.stage ?? `正在连接 ${providerLabelRef.current}…`, text: buffered?.text ?? '' });
        setCanStop(true);
      }
    } catch (reason) {
      if (activeRequestIdRef.current !== requestId) return;
      activeRequestIdRef.current = undefined;
      pendingUserQueryRef.current = undefined;
      streamBufferRef.current = null;
      setPreparingMessage(undefined);
      setCanStop(false);
      setPendingUserQuery(undefined);
      setStreaming(undefined);
      busyRef.current = false;
      setBusy(false);
      setStopping(false);
      setError(`${readMessage(reason, '发送失败，请稍后重试。')} 当前问题、模型与材料选择已保留。`);
      setAnnouncement('AI 回答生成失败。');
      reportStatus({ phase: 'failed', requestId });
    }
  };

  const beginSend = async () => {
    if (busyRef.current) return;
    const trimmed = query.trim();
    if (!trimmed) { setError('请输入问题。'); textareaRef.current?.focus(); return; }
    if (!model) { setError('模型选项尚未加载完成，请稍候。'); return; }
    const input: AssistantRequest = {
      scope: effectiveScope,
      caseId: effectiveScope === 'case' ? currentCase?.id ?? null : null,
      query: trimmed,
      model,
      selectedDocumentIds: effectiveScope === 'case' ? selectedDocuments : [],
      selectedEvidenceIds: effectiveScope === 'case' ? selectedEvidence : []
    };
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    setStopped(undefined);
    setAnnouncement('正在生成…');
    setPreparingMessage('正在整理本地来源…');
    await startRequest(input);
  };

  const rebuildIndex = async () => {
    if (rebuilding || busyRef.current) return;
    setRebuilding(true);
    setIndexNotice(undefined);
    setError(undefined);
    try {
      const summary = await window.lawyerWorkbench.assistant.rebuildIndex();
      setIndexNotice(`本地索引已重建：${summary.chunkCount} 个片段，失败 ${summary.failed} 项。`);
      setCitationResetKey((value) => value + 1);
    } catch (reason) {
      setError(readMessage(reason, '重建本地索引失败，请稍后重试。'));
    } finally {
      setRebuilding(false);
    }
  };

  const markCopied = (id: string) => {
    setCopiedIds((current) => {
      if (current.has(id)) return current;
      const next = new Set(current);
      next.add(id);
      return next;
    });
    clearCopyTimer(id);
    const timer = window.setTimeout(() => {
      copyTimersRef.current.delete(id);
      setCopiedIds((current) => {
        if (!current.has(id)) return current;
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }, COPY_FEEDBACK_MS);
    copyTimersRef.current.set(id, timer);
  };

  const copyMessage = async (message: AssistantMessageView) => {
    const text = formatCopyText(message);
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else fallbackCopy(text);
      markCopied(message.id);
    } catch {
      try { fallbackCopy(text); markCopied(message.id); } catch {
        clearCopied(message.id);
        setError('复制失败，请手动选择回答文本复制。');
      }
    }
  };

  const openSource = (source: AssistantSource, messageId: string) => {
    setReturnMessageId(messageId);
    setReturnVisible(true);
    onOpenSource(source, messageId);
  };

  const onTextareaKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!busyRef.current) void beginSend();
    }
  };

  const selectedCount = selectedDocuments.length + selectedEvidence.length;
  const suggestions = useMemo(() => effectiveScope === 'case'
    ? ['总结本案已知事实并标出来源', '本案有哪些待核实事项？', '本周有哪些日程？']
    : ['检索全工作台中与交付有关的材料', '全工作台有哪些待办任务？', '本周有哪些日程？'], [effectiveScope]);
  const modelOptions = (options?.models ?? []).map((item) => ({ value: item.value, label: item.label }));
  const modelUnavailable = Boolean(options && modelOptions.length > 0 && !modelOptions.some((item) => item.value === model));
  const lastMessageId = [...messages].reverse().find((message) => message.role === 'assistant')?.id;

  if (!open) return null;

  return <aside
    id="assistant-drawer"
    className={`assistant-drawer${dragging ? ' dragging' : ''}`}
    style={{ width }}
    aria-label="AI 小助理"
    ref={drawerRef}
  >
    <div
      className="assistant-resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整 AI 小助理宽度"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, (typeof window === 'undefined' ? 1280 : window.innerWidth) - 320))}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={startResize}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); setWidth((current) => clampWidth(current + 20)); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); setWidth((current) => clampWidth(current - 20)); }
      }}
    />
    <header className="assistant-header">
      <div className="assistant-title">
        <Sparkles size={18} aria-hidden="true" />
        <div>
          <strong>AI 小助理</strong>
          <small>{effectiveScope === 'case' && currentCase ? `当前案件 · ${shortCaseName(currentCase.caseName)}` : '全工作台 · 本地全库检索'}</small>
        </div>
      </div>
      <div className="assistant-header-actions">
        {returnVisible && !readerOpen && lastMessageId && <button type="button" className="secondary-button assistant-return-button" onClick={returnToAnswer}>返回刚才的回答</button>}
        <IconTooltipButton className="icon-button" label="关闭 AI 小助理" onClick={onClose}><X size={18} /></IconTooltipButton>
      </div>
    </header>

    <div className="assistant-controls">
      <div className="assistant-scope" role="group" aria-label="检索范围">
        <button type="button" aria-pressed={effectiveScope === 'case'} disabled={!currentCase || busy} onClick={() => changeScope('case')}>当前案件{currentCase ? ` · ${shortCaseName(currentCase.caseName)}` : ''}</button>
        <button type="button" aria-pressed={effectiveScope === 'workspace'} disabled={busy} onClick={() => changeScope('workspace')}>全工作台</button>
      </div>
      <div className="assistant-model-row">
        <label className="assistant-model-field">模型
          <CustomSelect
            aria-label="小助理模型"
            value={modelUnavailable ? '' : model}
            disabled={busy || loadingOptions || modelOptions.length === 0}
            options={modelOptions}
            placeholder={loadingOptions ? '正在加载模型…' : '请选择模型'}
            onChange={changeModel}
          />
        </label>
        {options && !options.configured && <span className="assistant-config-warning" role="status">
          {options.providerLabel} 尚未配置：本地查日程/待办可直接使用，AI 问答请先配置。
          <button type="button" className="text-button" onClick={onOpenSettings}>去设置</button>
        </span>}
      </div>
      <div className="assistant-index-row">
        <button type="button" className="text-button" title="按当前案件、文书、证据、任务、日历和备注重新生成本地检索片段；不调用 AI" disabled={rebuilding || busy} onClick={() => void rebuildIndex()}>
          {rebuilding ? '正在重建本地索引…' : '重建本地索引'}
        </button>
        <button type="button" className="text-button" title="在设置页查看并修改内置 AI 小助理规则" onClick={() => (onOpenRules ?? onOpenSettings)()}>
          查看与修改规则
        </button>
        {indexNotice && <small role="status">{indexNotice}</small>}
      </div>
      {loadingOptions && <p className="assistant-hint" role="status">正在检查 {options?.providerLabel ?? 'AI 服务'} 配置与本案材料…</p>}
      {optionsError && <p className="form-error" role="alert">{optionsError}</p>}
      {options && effectiveScope === 'case' && currentCase && <details className="assistant-material-picker">
        <summary>指定引用材料{selectedCount > 0 ? `（已选 ${selectedCount} 项）` : '（可选）'}</summary>
        <p className="assistant-hint">只勾选你希望优先作为依据的本案材料；不勾选时，小助理会在本案内检索相关材料。</p>
        <div className="assistant-material-group">
          <strong>文书</strong>
          {options.documents.length === 0 ? <small className="subtle-empty">本案暂无文书</small> : options.documents.map((document) => <label key={document.id} className={`assistant-material-item${document.readable ? '' : ' disabled'}`}>
            <input type="checkbox" checked={selectedDocuments.includes(document.id)} disabled={!document.readable || busy} onChange={(event) => toggleDocument(document.id, event.target.checked)} />
            <span><b>{document.title}</b><small>{document.documentType}{document.readable ? ' · 可读取文本' : ` · ${document.reason ?? '不可读取正文'}`}</small></span>
          </label>)}
        </div>
        <div className="assistant-material-group">
          <strong>证据</strong>
          {options.evidence.length === 0 ? <small className="subtle-empty">本案暂无证据记录</small> : options.evidence.map((item) => <label key={item.id} className="assistant-material-item">
            <input type="checkbox" checked={selectedEvidence.includes(item.id)} disabled={busy} onChange={(event) => toggleEvidence(item.id, event.target.checked)} />
            <span><b>{item.title}</b><small>{item.evidenceType}</small></span>
          </label>)}
        </div>
      </details>}
    </div>

    <p className="sr-only" role="status">{announcement}</p>
    <div className="assistant-messages-wrap">
      <div className="assistant-messages" ref={messagesRef} onScroll={onMessagesScroll} data-following={following ? 'true' : 'false'}>
      {loadingHistory && <p className="table-message" role="status">正在读取历史对话…</p>}
      {historyError && <p className="form-error" role="alert">{historyError}</p>}
      {!loadingHistory && messages.length === 0 && !pendingUserQuery && !streaming && <div className="assistant-empty">
        <p>可以直接问日程、待办，也可以在当前案件或全工作台中检索材料并起草可核对的草稿。</p>
        <div className="assistant-suggestions">
          {suggestions.map((suggestion) => <button key={suggestion} type="button" className="secondary-button" disabled={busy} onClick={() => { setQuery(suggestion); textareaRef.current?.focus(); }}>{suggestion}</button>)}
        </div>
        <small>本地查日程/待办不会调用 AI 服务；需要 AI 分析时，会把本地检出的来源直接发给 {options?.providerLabel ?? '当前生效厂商'} 生成可核对草稿。</small>
      </div>}
      {messages.map((message) => message.role === 'user'
        ? <div key={message.id} className="assistant-message assistant-message-user" data-assistant-message-id={message.id}>
          <span className="assistant-role">你</span>
          <p>{message.content}</p>
        </div>
        : <AssistantMessageCard
          key={message.id}
          message={message}
          copied={copiedIds.has(message.id)}
          onCopy={() => void copyMessage(message)}
          onOpenSource={openSource}
          citationResetKey={citationResetKey}
        />)}
      {pendingUserQuery && <div className="assistant-message assistant-message-user" data-assistant-message-id={`pending-user-${activeRequestIdRef.current ?? ''}`}>
        <span className="assistant-role">你</span>
        <p>{pendingUserQuery}</p>
      </div>}
      {streaming && <div className="assistant-message assistant-message-assistant assistant-streaming">
        <div className="assistant-draft-banner"><strong>{ASSISTANT_DISCLAIMER}</strong><span>正在生成草稿，不会自动写回案件。</span></div>
        <p className="assistant-stream-stage">{streaming.stage}</p>
        <pre className="assistant-stream-text">{streaming.text || `正在等待 ${options?.providerLabel ?? 'AI 服务'} 返回内容…`}</pre>
      </div>}
      </div>
      {hasNewContent && <button type="button" className="assistant-jump-latest" onClick={jumpToLatest}>
        <ArrowDown size={14} aria-hidden="true" /> {streaming ? '生成中 · 有新内容 ↓' : '查看末尾 ↓'}
      </button>}
    </div>

    <footer className="assistant-composer">
      {preparingMessage && <p className="operation-feedback">{preparingMessage}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {stopped && <p className="operation-feedback">{stopped}</p>}
      <div className="assistant-input-wrap">
        <textarea
          ref={textareaRef}
          aria-label="向 AI 小助理提问"
          placeholder="输入问题… 例如：总结本案已知事实并标出来源；或：本周有哪些日程。Enter 发送，Shift+Enter 换行。"
          value={query}
          rows={3}
          disabled={busy}
          onChange={(event) => { setQuery(event.target.value); if (error) setError(undefined); if (stopped) setStopped(undefined); }}
          onKeyDown={onTextareaKeyDown}
        />
        {busy
          ? <button type="button" className="danger-button assistant-stop-button" disabled={stopping || !canStop} onClick={stop}><Square size={14} aria-hidden="true" /> {stopping ? '正在停止…' : canStop ? '停止' : '准备中…'}</button>
          : <button type="button" className="primary-button assistant-send-button" disabled={!query.trim() || !model || modelUnavailable} onClick={() => void beginSend()}><Send size={15} aria-hidden="true" /> 发送</button>}
      </div>
      <small className="assistant-footer-note">AI 结果仅为草稿，需要人工审核；不自动写回案件。来源编号只来自本次实际发送的本地内容。</small>
    </footer>

    </aside>;
}

function assistantSourceCard(source: AssistantSource): CitationCardData {
  return {
    typeLabel: SEARCH_SOURCE_LABELS[source.sourceType] ?? source.sourceType,
    title: source.title,
    caseName: source.caseName,
    locator: source.locator,
    excerpt: source.excerpt
  };
}

function AssistantMessageCard({
  message,
  copied,
  onCopy,
  onOpenSource,
  citationResetKey
}: {
  message: AssistantMessageView;
  copied: boolean;
  onCopy(): void;
  onOpenSource(source: AssistantSource, messageId: string): void;
  citationResetKey: number;
}): ReactElement {
  const sourceByNumber = new Map(message.sources.map((source) => [source.number, source]));
  const parts = message.content.split(/(\[S\d+\])/g);
  const emptyStopped = message.status === 'stopped' && !message.content.trim();
  const label = message.mode === 'local'
    ? '本地查询结果 · 未调用 AI 服务'
    : message.status === 'stopped'
      ? `${ASSISTANT_DISCLAIMER}（已停止，以下为部分草稿）`
      : message.status === 'error'
        ? `${ASSISTANT_DISCLAIMER}（生成中断，以下为部分草稿）`
        : ASSISTANT_DISCLAIMER;
  return <div className="assistant-message assistant-message-assistant" data-assistant-message-id={message.id}>
    <div className={`assistant-draft-banner${message.mode === 'local' ? ' local' : ''}`}>
      <strong>{label}</strong>
      <span>{message.mode === 'local' ? '直接来自工作台本地数据，未发送给 AI。' : '仅显示为草稿，不会自动写回案件；引用编号仅来自本次实际发送的来源。'}</span>
    </div>
    <div className="assistant-message-content">
      {emptyStopped
        ? <p className="subtle-empty">已停止生成，未产生内容；问题与选择仍保留在输入区。</p>
        : <p>{parts.map((part, index) => {
          const match = /^\[S(\d+)\]$/.exec(part);
          if (!match) return part;
          const number = Number(match[1]);
          const source = sourceByNumber.get(number);
          if (!source) return <span key={`missing-${index}`} className="assistant-unverified">[S{number} · 待核实]</span>;
          return <CitationTrigger
            key={`cite-${number}-${index}`}
            card={assistantSourceCard(source)}
            className="assistant-citation-chip"
            resetKey={`${citationResetKey}-${message.id}-${source.key}-${number}`}
            onActivate={() => onOpenSource(source, message.id)}
          >[S{number}]</CitationTrigger>;
        })}</p>}
    </div>
    {message.status === 'stopped' && !emptyStopped && <p className="assistant-hint">已停止生成，以上为保留的部分草稿。</p>}
    <div className="assistant-message-actions">
      <button type="button" className="text-button" onClick={onCopy}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? '已复制' : '复制回答'}</button>
      {message.mode === 'local' && <small>未调用 AI，未产生费用</small>}
    </div>
    {message.sources.length > 0 && <details className="assistant-source-list">
      <summary>本次发送来源（{message.sources.length} 项，只有这些编号可点回原文）</summary>
      <ol>
        {message.sources.map((source) => <li key={source.key}>
          <button type="button" className="source-link" onClick={() => onOpenSource(source, message.id)}>来源 {source.number} · {sourceTitle(source)}</button>
          <small>{source.excerpt.length > 160 ? `${source.excerpt.slice(0, 160)}…` : source.excerpt}</small>
        </li>)}
      </ol>
    </details>}
  </div>;
}

