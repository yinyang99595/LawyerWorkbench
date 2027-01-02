import {
  type ChangeEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { ArrowDown, Check, ChevronDown, Copy, ImagePlus, Send, Sparkles, Square, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { IconTooltipButton } from '../components/icon-tooltip';
import {
  ASSISTANT_DISCLAIMER,
  type AssistantHistory,
  type AssistantMessageView,
  type AssistantOptions,
  type AssistantScope,
  type AssistantSource,
  type AssistantStartInput
} from '../../shared/assistant';
import { resolveModelImageCapability, type AiImageInput, type AiImageLimits } from '../../shared/ai';
import { SEARCH_SOURCE_LABELS } from '../../shared/search';
import { CustomSelect } from '../components/custom-select';
import { scrollBehavior } from '../components/motion';
import { CitationTrigger, type CitationCardData } from '../components/citation-card';
import { GlassSegmented } from '../components/glass-segmented';
import { useModalFocusTrap } from '../components/use-modal-focus-trap';
import {
  acceptImageFiles,
  defaultImageLimits,
  describeImageModelIssue,
  extractClipboardImageFiles,
  formatImageSize,
  type PendingImage,
  type RejectedImage
} from './assistant-images';
import { assistantCloseDelay } from './assistant-motion';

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
  /** 每次显式打开递增；用于区分“新打开”（聚焦输入框或定位回答）与普通重渲染。 */
  openTick?: number;
  /** 打开意图：input（顶栏按钮/快捷键）聚焦输入框；answer（查看后台回答/引用来源）定位回答，不抢焦点到输入框。 */
  openFocus?: 'input' | 'answer';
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

interface ScopeDraft {
  query: string;
  images: PendingImage[];
}

interface SendDraft {
  scope: AssistantScope;
  caseId: string | null;
  query: string;
  model: string;
  selectedDocumentIds: string[];
  selectedEvidenceIds: string[];
  images: PendingImage[];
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

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
  } catch { /* 忽略 matchMedia 不可用。 */ }
  return typeof document !== 'undefined' && document.documentElement.classList.contains('reduced-motion');
}

function makeTempUserMessage(query: string, requestId: string, imageCount = 0, assistant?: AssistantMessageView): AssistantMessageView {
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
    ...(imageCount > 0 ? { imageCount } : {}),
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

function dataTransferHasFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  const types = dataTransfer.types ? Array.from(dataTransfer.types as ArrayLike<string>) : [];
  return types.includes('Files') || (dataTransfer.files?.length ?? 0) > 0;
}

export function AssistantDrawer({
  open,
  openTick = 0,
  openFocus = 'input',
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
  const scopeKey = effectiveScope === 'case' ? `case:${currentCaseId ?? ''}` : 'workspace';

  // 开合状态：rendered=节点是否挂载；shown=是否已进入打开终态（data-open="true" 由 open && shown 派生）。
  // 常规打开先以关闭态挂载并让浏览器算出关闭态样式，下一帧再切到打开态，首开/关闭后重开都有真实入场过渡；
  // 关闭时先进入退场（节点保留到退场结束、立即 inert/移出无障碍树），再次打开可从中断处直接反向。
  const [rendered, setRendered] = useState(false);
  const [shown, setShown] = useState(false);
  const renderedRef = useRef(false);
  renderedRef.current = rendered;
  const shownRef = useRef(false);
  shownRef.current = shown;
  const closeTimerRef = useRef<number | undefined>(undefined);
  const openFrameRef = useRef<number | undefined>(undefined);
  const openRef = useRef(open);
  openRef.current = open;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [width, setWidth] = useState(readStoredWidth);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [options, setOptions] = useState<AssistantOptions>();
  const optionsRef = useRef<AssistantOptions | undefined>(options);
  optionsRef.current = options;
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [optionsError, setOptionsError] = useState<string>();
  const [rebuilding, setRebuilding] = useState(false);
  const [indexNotice, setIndexNotice] = useState<string>();
  const [model, setModel] = useState('');
  const [selectedDocuments, setSelectedDocuments] = useState<string[]>([]);
  const [selectedEvidence, setSelectedEvidence] = useState<string[]>([]);
  const [messages, setMessages] = useState<AssistantMessageView[]>([]);
  const messagesRef = useRef<AssistantMessageView[]>(messages);
  messagesRef.current = messages;
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string>();
  const [query, setQuery] = useState('');
  const queryRef = useRef(query);
  queryRef.current = query;
  const [images, setImages] = useState<PendingImage[]>([]);
  const imagesRef = useRef<PendingImage[]>(images);
  imagesRef.current = images;
  const [rejectedImages, setRejectedImages] = useState<RejectedImage[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [contextExpanded, setContextExpanded] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const confirmOpenRef = useRef(confirmOpen);
  confirmOpenRef.current = confirmOpen;
  const [busy, setBusy] = useState(false);
  const [canStop, setCanStop] = useState(false);
  const [preparingMessage, setPreparingMessage] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const [stopped, setStopped] = useState<string>();
  const [streaming, setStreaming] = useState<StreamingState>();
  const [pendingUserQuery, setPendingUserQuery] = useState<string>();
  const [pendingImageCount, setPendingImageCount] = useState(0);
  const [copiedIds, setCopiedIds] = useState<Set<string>>(() => new Set());
  const [returnMessageId, setReturnMessageId] = useState<string>();
  const [returnVisible, setReturnVisible] = useState(false);
  const [following, setFollowing] = useState(true);
  const [hasNewContent, setHasNewContent] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [citationResetKey, setCitationResetKey] = useState(0);

  const drawerRef = useRef<HTMLElement>(null);
  const messagesRef2 = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const activeRequestIdRef = useRef<string | undefined>(undefined);
  const pendingUserQueryRef = useRef<string | undefined>(undefined);
  const pendingImageCountRef = useRef(0);
  const streamBufferRef = useRef<{ stage: string; text: string } | null>(null);
  const optionsSeq = useRef(0);
  const historySeq = useRef(0);
  const loadedHistoryKeyRef = useRef<string | null>(null);
  const providerLabelRef = useRef('AI 服务');
  providerLabelRef.current = options?.providerLabel ?? 'AI 服务';
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const followingRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const scrollFrameRef = useRef<number | undefined>(undefined);
  const copyTimersRef = useRef<Map<string, number>>(new Map());
  const draftsRef = useRef<Map<string, ScopeDraft>>(new Map());
  const activeScopeKeyRef = useRef(scopeKey);
  const handledOpenRef = useRef(false);
  const lastOpenTickRef = useRef(openTick);
  const openedBeforeRef = useRef(false);
  const newContentWhileClosedRef = useRef(false);
  const pendingAnswerScrollRef = useRef(false);
  const addQueueRef = useRef<Promise<void>>(Promise.resolve());
  const limitsRef = useRef<AiImageLimits>(defaultImageLimits());

  const provider = options?.provider ?? 'deepseek';
  const imageCapability = model ? resolveModelImageCapability(provider, model) : null;
  const effectiveImageLimits: AiImageLimits = imageCapability?.supported ? imageCapability.limits : defaultImageLimits();
  limitsRef.current = effectiveImageLimits;
  const imageModelIssue = images.length > 0 && imageCapability?.supported
    ? describeImageModelIssue(images, imageCapability.limits, imageCapability.limits.mediaTypes)
    : null;
  const imagesUnsupported = images.length > 0 && Boolean(options) && Boolean(model) && !(imageCapability?.supported ?? false);
  const selectedModelLabel = options?.models.find((item) => item.value === model)?.label ?? model;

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

  // 卸载时释放所有作用域草稿与当前待发图片的 object URL，避免内存泄漏。
  useEffect(() => () => {
    const seen = new Set<string>();
    const revoke = (url: string) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      try { URL.revokeObjectURL(url); } catch { /* 忽略 */ }
    };
    for (const draft of draftsRef.current.values()) draft.images.forEach((image) => revoke(image.previewUrl));
    imagesRef.current.forEach((image) => revoke(image.previewUrl));
  }, []);

  // 开合状态机：先挂载到关闭态 → 强制浏览器计算关闭态样式 → 下一帧切打开态；关闭保留节点到退场结束（加一帧余量）；中途可反向。
  useEffect(() => {
    const cancelPendingOpenFrame = () => {
      if (openFrameRef.current !== undefined) {
        window.cancelAnimationFrame(openFrameRef.current);
        openFrameRef.current = undefined;
      }
    };
    const cancelPendingCloseTimer = () => {
      if (closeTimerRef.current !== undefined) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = undefined;
      }
    };
    if (open) {
      cancelPendingCloseTimer();
      if (prefersReducedMotionNow()) {
        cancelPendingOpenFrame();
        if (!renderedRef.current || !shownRef.current) {
          setShown(true);
          setRendered(true);
        }
        return;
      }
      if (!renderedRef.current) {
        // 首次打开或关闭已完成：先以关闭态挂载，等提交后的样式缓存生效再切到打开态。
        cancelPendingOpenFrame();
        setRendered(true);
        return;
      }
      if (shownRef.current || openFrameRef.current !== undefined) return;
      // 强制读取一次计算样式，确保 transition 有真实的关闭态起点（首开挂载后、退场中途反向都走这里）。
      const node = drawerRef.current;
      if (node) void window.getComputedStyle(node).transform;
      openFrameRef.current = window.requestAnimationFrame(() => {
        openFrameRef.current = undefined;
        setShown(true);
      });
      return;
    }
    // open === false：立即进入关闭态（data-open 由 open && shown 派生），节点保留到退场结束。
    cancelPendingOpenFrame();
    if (shownRef.current) setShown(false);
    if (!renderedRef.current || closeTimerRef.current !== undefined) return;
    if (prefersReducedMotionNow()) {
      setShown(false);
      setRendered(false);
      return;
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = undefined;
      setRendered(false);
    }, assistantCloseDelay());
  }, [open, rendered, shown]);

  // 卸载时清理未完成的退场定时器与入场帧，避免对已卸载组件更新状态。
  useEffect(() => () => {
    if (closeTimerRef.current !== undefined) window.clearTimeout(closeTimerRef.current);
    if (openFrameRef.current !== undefined) window.cancelAnimationFrame(openFrameRef.current);
  }, []);

  // 关闭开始时立即从无障碍树移除并设为 inert，不等动画结束。
  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    drawer.inert = !open;
    if (!open) {
      if (drawer.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
  }, [open, rendered]);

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

  // 作用域草稿隔离：切换案件/范围时保存当前草稿并载入目标作用域草稿，不把上一个案件的文字或图片带过去。
  useEffect(() => {
    if (activeScopeKeyRef.current === scopeKey) return;
    draftsRef.current.set(activeScopeKeyRef.current, { query: queryRef.current, images: imagesRef.current });
    activeScopeKeyRef.current = scopeKey;
    const next = draftsRef.current.get(scopeKey);
    const nextQuery = next?.query ?? '';
    const nextImages = next?.images ?? [];
    queryRef.current = nextQuery;
    imagesRef.current = nextImages;
    setQuery(nextQuery);
    setImages(nextImages);
    setRejectedImages([]);
    setError(undefined);
    setStopped(undefined);
  }, [scopeKey]);

  // 选项加载：首次打开显示加载；后续重新打开保留上次选项并在后台静默刷新，不清空当前模型/材料选择。
  useEffect(() => {
    if (!open) return undefined;
    const seq = ++optionsSeq.current;
    const silent = Boolean(optionsRef.current);
    if (!silent) {
      setOptionsError(undefined);
      setLoadingOptions(true);
    }
    void window.lawyerWorkbench.assistant.options({ caseId: currentCaseId ?? null }).then((next) => {
      if (seq !== optionsSeq.current) return;
      setOptions(next);
      setModel((current) => next.models.some((item) => item.value === current) ? current : next.defaultModel);
      setSelectedDocuments((current) => current.filter((id) => next.documents.some((doc) => doc.id === id && doc.readable)));
      setSelectedEvidence((current) => current.filter((id) => next.evidence.some((item) => item.id === id)));
      setOptionsError(undefined);
    }).catch((reason) => {
      if (seq !== optionsSeq.current) return;
      setOptionsError(readMessage(reason, '小助理配置或材料列表加载失败，请稍后重试。'));
    }).finally(() => {
      if (seq === optionsSeq.current) setLoadingOptions(false);
    });
    return () => { optionsSeq.current += 1; };
  }, [open, currentCaseId]);

  // 历史加载：首次打开/切换作用域可显示加载；后续重新打开立即显示上次对话并后台静默同步，不清空消息。
  useEffect(() => {
    if (!open) return undefined;
    if (busyRef.current) return undefined;
    const key = `${effectiveScope}:${historyCaseId ?? ''}`;
    const silent = loadedHistoryKeyRef.current === key;
    const seq = ++historySeq.current;
    if (!silent) {
      setMessages([]);
      setLoadingHistory(true);
      setHistoryError(undefined);
    }
    void window.lawyerWorkbench.assistant.history({
      scope: effectiveScope,
      caseId: historyCaseId
    }).then((history: AssistantHistory) => {
      if (seq !== historySeq.current) return;
      const same = silent && messagesRef.current.length > 0 && JSON.stringify(messagesRef.current) === JSON.stringify(history.messages);
      if (!same) {
        setMessages(history.messages);
        setReturnVisible(false);
        setCitationResetKey((value) => value + 1);
      }
      loadedHistoryKeyRef.current = key;
      setHistoryError(undefined);
    }).catch((reason) => {
      if (seq !== historySeq.current) return;
      setHistoryError(readMessage(reason, '历史对话读取失败，仍可继续提问。'));
    }).finally(() => {
      if (seq === historySeq.current) setLoadingHistory(false);
    });
    return () => { historySeq.current += 1; };
  }, [open, effectiveScope, historyCaseId]);

  const scheduleScrollToBottom = useCallback(() => {
    if (scrollFrameRef.current !== undefined) return;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = undefined;
      const container = messagesRef2.current;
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

  const lastAssistantId = [...messages].reverse().find((message) => message.role === 'assistant')?.id;
  const lastAssistantIdRef = useRef<string | undefined>(lastAssistantId);
  lastAssistantIdRef.current = lastAssistantId;

  // 显式打开（顶栏按钮/快捷键 → 立即聚焦输入框，不等动画结束；查看后台回答/引用来源 → 定位回答，不抢焦点）。
  useEffect(() => {
    if (!open) {
      handledOpenRef.current = false;
      return;
    }
    // 节点挂载并切到打开态（visibility: visible）后立即聚焦；发生在入场动画的下一帧，不等 280ms 动画结束。
    if (!rendered || !shown) return;
    openedBeforeRef.current = true;
    if (handledOpenRef.current && lastOpenTickRef.current === openTick) return;
    handledOpenRef.current = true;
    lastOpenTickRef.current = openTick;
    if (openFocus === 'answer') {
      pendingAnswerScrollRef.current = true;
      const targetId = lastAssistantIdRef.current;
      if (targetId) {
        pendingAnswerScrollRef.current = false;
        window.setTimeout(() => scrollToMessage(targetId), 0);
      }
      return;
    }
    textareaRef.current?.focus({ preventScroll: true });
  }, [open, rendered, shown, openTick, openFocus, scrollToMessage]);

  useEffect(() => {
    if (!open || !pendingAnswerScrollRef.current) return;
    const targetId = lastAssistantIdRef.current;
    if (!targetId) return;
    pendingAnswerScrollRef.current = false;
    window.setTimeout(() => scrollToMessage(targetId), 0);
  }, [messages, open, scrollToMessage]);

  // 内容变化（流式/完成/历史首次载入）：只在抽屉可见时处理跟随；关闭期间有新内容则记录，重开按原跟随状态决定是否到末尾。
  useEffect(() => {
    if (!openRef.current) {
      if (openedBeforeRef.current && followingRef.current) newContentWhileClosedRef.current = true;
      return;
    }
    if (followingRef.current) {
      scheduleScrollToBottom();
    } else {
      setHasNewContent(true);
    }
  }, [messages, pendingUserQuery, streaming?.text, streaming?.stage, scheduleScrollToBottom]);

  // 重新打开：保留原滚动位置；只有关闭期间确实到达新内容且之前处于跟随状态时才跳到末尾。
  useEffect(() => {
    if (!open) return;
    if (newContentWhileClosedRef.current) {
      newContentWhileClosedRef.current = false;
      if (followingRef.current) scheduleScrollToBottom();
    }
  }, [open, scheduleScrollToBottom]);

  // 生成结束后（仍在抽屉内）把焦点还给输入框，方便继续追问；不抢“查看后台回答/引用来源”的定位。
  const wasBusyRef = useRef(false);
  useEffect(() => {
    if (!open) { wasBusyRef.current = false; return; }
    const wasBusy = wasBusyRef.current;
    wasBusyRef.current = busy;
    if (!wasBusy || busy) return;
    if (openFocus === 'answer') return;
    const active = document.activeElement;
    if (!active || active === document.body || drawerRef.current?.contains(active)) {
      textareaRef.current?.focus({ preventScroll: true });
    }
  }, [busy, open, openFocus]);

  const onMessagesScroll = useCallback(() => {
    const container = messagesRef2.current;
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
    const container = messagesRef2.current;
    if (!container) return;
    programmaticScrollRef.current = true;
    container.scrollTop = container.scrollHeight;
    window.requestAnimationFrame(() => { programmaticScrollRef.current = false; });
  }, []);

  const returnToAnswer = useCallback(() => {
    onReturnToAnswer?.();
    setReturnVisible(false);
    scrollToMessage(returnMessageId);
  }, [onReturnToAnswer, returnMessageId, scrollToMessage]);

  useEffect(() => {
    if (returnTick <= 0) return;
    setReturnVisible(false);
    const targetId = returnMessageId ?? [...messages].reverse().find((message) => message.role === 'assistant')?.id;
    window.setTimeout(() => scrollToMessage(targetId), 0);
  }, [returnTick, returnMessageId, messages, scrollToMessage]);

  const clearComposerAfterSuccess = useCallback(() => {
    const currentImages = imagesRef.current;
    for (const image of currentImages) {
      if (image.previewUrl) {
        try { URL.revokeObjectURL(image.previewUrl); } catch { /* 忽略 */ }
      }
    }
    imagesRef.current = [];
    queryRef.current = '';
    setImages([]);
    setQuery('');
    setRejectedImages([]);
    draftsRef.current.delete(activeScopeKeyRef.current);
  }, []);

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
        const pendingImages = pendingImageCountRef.current;
        pendingUserQueryRef.current = undefined;
        pendingImageCountRef.current = 0;
        streamBufferRef.current = null;
        setPendingUserQuery(undefined);
        setPendingImageCount(0);
        setStreaming(undefined);
        setPreparingMessage(undefined);
        setMessages((current) => pendingQuery
          ? [...current, makeTempUserMessage(pendingQuery, requestId, pendingImages, event.message), event.message]
          : [...current, event.message]);
        activeRequestIdRef.current = undefined;
        setCanStop(false);
        busyRef.current = false;
        setBusy(false);
        setStopping(false);
        if (event.type === 'complete') {
          clearComposerAfterSuccess();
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
        const pendingImages = pendingImageCountRef.current;
        pendingUserQueryRef.current = undefined;
        pendingImageCountRef.current = 0;
        streamBufferRef.current = null;
        setPendingUserQuery(undefined);
        setPendingImageCount(0);
        setStreaming(undefined);
        setPreparingMessage(undefined);
        if (pendingQuery) {
          setMessages((current) => [...current, makeTempUserMessage(pendingQuery, requestId, pendingImages)]);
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
  }, [reportStatus, clearComposerAfterSuccess]);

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

  // Esc 关闭小助理：内部下拉/提示层/模态确认先接管，抽屉只处理未被消费的 Esc。
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (confirmOpenRef.current) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (document.querySelector('.custom-select-popover')) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.custom-select-popover, .icon-tooltip-card, .citation-card')) return;
      event.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // 图片发送确认框：Esc 取消（优先于抽屉关闭），焦点陷阱与背景 inert 由 useModalFocusTrap 负责。
  useModalFocusTrap(confirmRef, confirmOpen);
  useEffect(() => {
    if (!confirmOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setConfirmOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmOpen]);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragRef.current = { startX: event.clientX, startWidth: width };
    setDragging(true);
  };

  const changeScope = (next: AssistantScope) => {
    if (busyRef.current || confirmOpenRef.current || next === effectiveScope) return;
    manualScopeRef.current = true;
    loadedHistoryKeyRef.current = null;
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
    if (busyRef.current || confirmOpenRef.current) return;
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

  const startRequest = async (draft: SendDraft): Promise<void> => {
    const requestId = createRequestId();
    activeRequestIdRef.current = requestId;
    pendingUserQueryRef.current = draft.query;
    pendingImageCountRef.current = draft.images.length;
    streamBufferRef.current = null;
    setCanStop(false);
    setError(undefined);
    setStopped(undefined);
    setAnnouncement('正在生成…');
    reportStatus({ phase: 'generating', requestId });
    const imagePayload: AiImageInput[] = draft.images.map((image) => ({ mediaType: image.mediaType, dataBase64: image.dataBase64 }));
    const payload = {
      scope: draft.scope,
      caseId: draft.caseId,
      query: draft.query,
      model: draft.model,
      selectedDocumentIds: draft.selectedDocumentIds,
      selectedEvidenceIds: draft.selectedEvidenceIds,
      requestId,
      ...(imagePayload.length > 0 ? { images: imagePayload } : {})
    } as AssistantStartInput;
    try {
      const result = await window.lawyerWorkbench.assistant.send(payload);
      // 旧请求的迟到结果不能覆盖新请求的状态。
      if (activeRequestIdRef.current !== requestId) {
        if (result.kind === 'error') setPreparingMessage(undefined);
        return;
      }
      setPreparingMessage(undefined);
      if (result.kind === 'error') {
        activeRequestIdRef.current = undefined;
        pendingUserQueryRef.current = undefined;
        pendingImageCountRef.current = 0;
        streamBufferRef.current = null;
        setCanStop(false);
        setPendingUserQuery(undefined);
        setPendingImageCount(0);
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
        pendingImageCountRef.current = 0;
        streamBufferRef.current = null;
        setCanStop(false);
        busyRef.current = false;
        setBusy(false);
        setStopping(false);
        setMessages((current) => [...current, makeTempUserMessage(draft.query, requestId, draft.images.length, result.message), result.message]);
        clearComposerAfterSuccess();
        setStopped(undefined);
        setAnnouncement('AI 回答已生成。');
        reportStatus({ phase: 'completed', requestId });
        return;
      }
      // kind === 'started'：若流式事件已经完成，就不再切换按钮；否则补齐缓冲的流式内容。
      if (activeRequestIdRef.current === requestId) {
        const buffered = streamBufferRef.current as { stage: string; text: string } | null;
        streamBufferRef.current = null;
        setPendingUserQuery(draft.query);
        setPendingImageCount(draft.images.length);
        setStreaming({ requestId, stage: buffered?.stage ?? `正在连接 ${providerLabelRef.current}…`, text: buffered?.text ?? '' });
        setCanStop(true);
      }
    } catch (reason) {
      if (activeRequestIdRef.current !== requestId) return;
      activeRequestIdRef.current = undefined;
      pendingUserQueryRef.current = undefined;
      pendingImageCountRef.current = 0;
      streamBufferRef.current = null;
      setPreparingMessage(undefined);
      setCanStop(false);
      setPendingUserQuery(undefined);
      setPendingImageCount(0);
      setStreaming(undefined);
      busyRef.current = false;
      setBusy(false);
      setStopping(false);
      setError(`${readMessage(reason, '发送失败，请稍后重试。')} 当前问题、模型与材料选择已保留。`);
      setAnnouncement('AI 回答生成失败。');
      reportStatus({ phase: 'failed', requestId });
    }
  };

  const buildDraft = (): SendDraft => ({
    scope: effectiveScope,
    caseId: effectiveScope === 'case' ? currentCase?.id ?? null : null,
    query: query.trim(),
    model,
    selectedDocumentIds: effectiveScope === 'case' ? selectedDocuments : [],
    selectedEvidenceIds: effectiveScope === 'case' ? selectedEvidence : [],
    images: [...imagesRef.current]
  });

  const launchSend = (draft: SendDraft): void => {
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    setStopped(undefined);
    setAnnouncement('正在生成…');
    setPreparingMessage('正在整理本地来源…');
    void startRequest(draft);
  };

  const beginSend = () => {
    if (busyRef.current || confirmOpenRef.current) return;
    const trimmed = query.trim();
    if (!trimmed) { setError('请输入问题。'); textareaRef.current?.focus(); return; }
    if (!model) { setError('模型选项尚未加载完成，请稍候。'); return; }
    const pending = imagesRef.current;
    if (pending.length > 0) {
      if (!imageCapability?.supported) {
        setError('当前模型尚未核实支持图片输入，请切换支持图片的模型后再发送；已添加的图片会保留。');
        return;
      }
      if (imageModelIssue) { setError(imageModelIssue); return; }
      // 有图片时先弹出一次明确的外发确认：确认前不发起任何网络请求。
      setConfirmOpen(true);
      return;
    }
    launchSend(buildDraft());
  };

  const confirmImageSend = () => {
    if (busyRef.current) return;
    const draft = buildDraft();
    setConfirmOpen(false);
    launchSend(draft);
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

  const addFiles = useCallback((files: File[]) => {
    if (files.length === 0) return Promise.resolve();
    const run = async () => {
      const result = await acceptImageFiles(files, imagesRef.current, limitsRef.current);
      if (result.accepted.length > 0) {
        const next = [...imagesRef.current, ...result.accepted];
        imagesRef.current = next;
        setImages(next);
        setError(undefined);
        setStopped(undefined);
      }
      if (result.rejected.length > 0) {
        setRejectedImages((current) => [...current, ...result.rejected]);
      }
    };
    addQueueRef.current = addQueueRef.current.then(run, run);
    return addQueueRef.current;
  }, []);

  const removeImage = (id: string) => {
    const target = imagesRef.current.find((image) => image.id === id);
    if (!target) return;
    if (target.previewUrl) {
      try { URL.revokeObjectURL(target.previewUrl); } catch { /* 忽略 */ }
    }
    const next = imagesRef.current.filter((image) => image.id !== id);
    imagesRef.current = next;
    setImages(next);
  };

  const onFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    void addFiles(files);
  };

  const onTextareaPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const files = extractClipboardImageFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void addFiles(files);
  };

  const onDragEnter = (event: ReactDragEvent<HTMLElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };
  const onDragOver = (event: ReactDragEvent<HTMLElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = (event: ReactDragEvent<HTMLElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };
  const onDrop = (event: ReactDragEvent<HTMLElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    void addFiles(files);
  };

  const onTextareaKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!busyRef.current && !confirmOpenRef.current) beginSend();
    }
  };

  const suggestions = useMemo(() => effectiveScope === 'case'
    ? ['总结本案已知事实并标出来源', '本案有哪些待核实事项？', '本周有哪些日程？']
    : ['检索全工作台中与交付有关的材料', '全工作台有哪些待办任务？', '本周有哪些日程？'], [effectiveScope]);
  const modelOptions = (options?.models ?? []).map((item) => ({ value: item.value, label: item.label }));
  const modelUnavailable = Boolean(options && modelOptions.length > 0 && !modelOptions.some((item) => item.value === model));
  const selectedCount = selectedDocuments.length + selectedEvidence.length;
  const totalImageBytes = images.reduce((sum, image) => sum + image.size, 0);
  const sendDisabled = !query.trim() || !model || modelUnavailable
    || (images.length > 0 && (Boolean(imagesUnsupported) || Boolean(imageModelIssue) || !options));
  const contextSummaryText = `${options?.providerLabel ?? 'AI 服务'} · ${selectedModelLabel || '未选模型'} · ${effectiveScope === 'case'
    ? (selectedCount > 0 ? `已选 ${selectedCount} 项材料` : '未指定材料')
    : '全工作台检索'}`;

  // 所有 hooks 必须在提前返回之前执行完毕。
  if (!rendered) return null;

  const openVisual = open && shown;
  return <aside
    id="assistant-drawer"
    className={`assistant-drawer${dragging ? ' dragging' : ''}`}
    style={{ width }}
    aria-label="AI 小助理"
    aria-hidden={!open ? 'true' : undefined}
    data-open={openVisual ? 'true' : 'false'}
    data-closing={!open && rendered ? 'true' : 'false'}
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
    <span className="assistant-edge" aria-hidden="true" />
    <div className="assistant-surface">
      <header className="assistant-header">
        <div className="assistant-title">
          <Sparkles size={18} aria-hidden="true" />
          <div>
            <strong>AI 小助理</strong>
            <small>{effectiveScope === 'case' && currentCase ? `当前案件 · ${shortCaseName(currentCase.caseName)}` : '全工作台 · 本地全库检索'}</small>
          </div>
        </div>
        <div className="assistant-header-actions">
          {returnVisible && !readerOpen && lastAssistantId && <button type="button" className="secondary-button assistant-return-button" onClick={returnToAnswer}>返回刚才的回答</button>}
          <IconTooltipButton className="icon-button" label="关闭 AI 小助理" onClick={onClose}><X size={18} /></IconTooltipButton>
        </div>
      </header>

      <div className="assistant-controls">
        <div className="assistant-context-bar">
          <GlassSegmented<AssistantScope>
            className="assistant-scope"
            ariaLabel="检索范围"
            value={effectiveScope}
            disabled={busy || confirmOpen}
            options={[
              { value: 'case', label: '当前案件', title: currentCase ? `当前案件 · ${currentCase.caseName}` : '当前案件（需先在案件页打开案件）', disabled: !currentCase },
              { value: 'workspace', label: '全工作台' }
            ]}
            onChange={(next) => changeScope(next)}
          />
          <button
            type="button"
            className="assistant-context-summary"
            aria-expanded={contextExpanded}
            aria-controls="assistant-context-panel"
            aria-label={`${contextExpanded ? '收起' : '展开'}上下文设置：${contextSummaryText}`}
            onClick={() => setContextExpanded((value) => !value)}
          >
            <span className="assistant-context-text">{contextSummaryText}</span>
            <ChevronDown size={14} aria-hidden="true" className="assistant-context-chevron" />
          </button>
        </div>
        {!currentCase && <p className="assistant-hint assistant-scope-hint">当前未打开案件，检索范围为全工作台。</p>}
        {options && !options.configured && <span className="assistant-config-warning" role="status">
          {options.providerLabel} 尚未配置：本地查日程/待办可直接使用，AI 问答请先配置。
          <button type="button" className="text-button" onClick={onOpenSettings}>去设置</button>
        </span>}
        {loadingOptions && <p className="assistant-hint" role="status">正在检查 {options?.providerLabel ?? 'AI 服务'} 配置与本案材料…</p>}
        {optionsError && <p className="form-error" role="alert">{optionsError}</p>}
        <div id="assistant-context-panel" className="assistant-context-panel" hidden={!contextExpanded}>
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
      </div>

      <p className="sr-only" role="status">{announcement}</p>
      <div className="assistant-messages-wrap">
        <div className="assistant-messages" ref={messagesRef2} onScroll={onMessagesScroll} data-following={following ? 'true' : 'false'}>
        {loadingHistory && messages.length === 0 && <p className="table-message" role="status">正在读取历史对话…</p>}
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
            {message.imageCount ? <span className="assistant-message-image-count">本次附 {message.imageCount} 张图片</span> : null}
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
          {pendingImageCount > 0 ? <span className="assistant-message-image-count">本次附 {pendingImageCount} 张图片</span> : null}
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

      <footer
        className={`assistant-composer${dragActive ? ' drag-active' : ''}`}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {dragActive && <div className="assistant-drop-overlay" aria-hidden="true">
          <div className="assistant-drop-stack">
            <span className="assistant-drop-card assistant-drop-card-3" />
            <span className="assistant-drop-card assistant-drop-card-2" />
            <span className="assistant-drop-card assistant-drop-card-1"><ImagePlus size={18} /></span>
          </div>
          <strong>松开以添加图片</strong>
          <small>仅示意，放下后显示真实缩略图；PNG / JPEG / WebP，最多 {effectiveImageLimits.maxImages} 张</small>
        </div>}
        {preparingMessage && <p className="operation-feedback">{preparingMessage}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {stopped && <p className="operation-feedback">{stopped}</p>}
        {rejectedImages.length > 0 && <div className="assistant-attachment-rejections" role="alert">
          <div className="assistant-attachment-rejections-head">
            <strong>以下 {rejectedImages.length} 项未添加</strong>
            <button type="button" className="text-button" onClick={() => setRejectedImages([])}>知道了</button>
          </div>
          <ul>
            {rejectedImages.map((item) => <li key={item.id}><b>{item.name}</b>：{item.reason}</li>)}
          </ul>
        </div>}
        {images.length > 0 && <div className="assistant-attachments" aria-label="待发送图片">
          <ul className="assistant-attachment-list">
            {images.map((image, index) => <li key={image.id} className="assistant-attachment" data-status="pending">
              <span className="assistant-attachment-thumb">
                {image.previewUrl ? <img src={image.previewUrl} alt={`待发图片 ${index + 1} 预览`} /> : <ImagePlus size={18} aria-hidden="true" />}
              </span>
              <span className="assistant-attachment-meta">
                <strong>待发送</strong>
                <small>{formatImageSize(image.size)}</small>
              </span>
              <button type="button" className="assistant-attachment-remove" aria-label={`移除图片 ${index + 1}：${image.name}`} disabled={busy} onClick={() => removeImage(image.id)}>
                <X size={12} aria-hidden="true" />
              </button>
            </li>)}
          </ul>
          <p className="assistant-attachment-hint">最多 {effectiveImageLimits.maxImages} 张 · 单张 ≤ {formatImageSize(effectiveImageLimits.maxImageBytes)} · 合计 ≤ {formatImageSize(effectiveImageLimits.maxTotalImageBytes)} · 已添加 {images.length} 张（{formatImageSize(totalImageBytes)}）</p>
        </div>}
        {imagesUnsupported && <p className="assistant-config-warning" role="status">
          当前模型 {selectedModelLabel || '未选模型'} 未核实支持图片输入，请切换支持图片的模型后再发送；已添加的图片会保留。
        </p>}
        {!imagesUnsupported && imageModelIssue && <p className="assistant-config-warning" role="status">{imageModelIssue}</p>}
        <div className="assistant-input-wrap">
          <div className="assistant-input-tools">
            <button type="button" className="secondary-button assistant-attach-button" disabled={busy} onClick={() => fileInputRef.current?.click()}>
              <ImagePlus size={15} aria-hidden="true" /> 图片
            </button>
            <input
              ref={fileInputRef}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              accept="image/png,image/jpeg,image/webp"
              multiple
              onChange={onFileInputChange}
            />
          </div>
          <textarea
            ref={textareaRef}
            aria-label="向 AI 小助理提问"
            placeholder="输入问题… 例如：总结本案已知事实并标出来源；或：本周有哪些日程。Enter 发送，Shift+Enter 换行。"
            value={query}
            rows={3}
            disabled={busy}
            onChange={(event) => { setQuery(event.target.value); if (error) setError(undefined); if (stopped) setStopped(undefined); }}
            onKeyDown={onTextareaKeyDown}
            onPaste={onTextareaPaste}
          />
          {busy
            ? <button type="button" className="danger-button assistant-stop-button" disabled={stopping || !canStop} onClick={stop}><Square size={14} aria-hidden="true" /> {stopping ? '正在停止…' : canStop ? '停止' : '准备中…'}</button>
            : <button type="button" className="primary-button assistant-send-button" disabled={sendDisabled} onClick={() => void beginSend()}><Send size={15} aria-hidden="true" /> 发送</button>}
        </div>
        <small className="assistant-footer-note">AI 结果仅为草稿，需要人工审核；不自动写回案件。来源编号只来自本次实际发送的本地内容。图片仅随本次请求发送，不写入案件、备份或历史。</small>
      </footer>
    </div>

    {confirmOpen && typeof document !== 'undefined' && createPortal(<div
      className="assistant-send-confirm-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) setConfirmOpen(false); }}
    >
      <div className="assistant-send-confirm" role="dialog" aria-modal="true" aria-labelledby="assistant-confirm-title" ref={confirmRef}>
        <h2 id="assistant-confirm-title">发送前确认</h2>
        <p>即将向 <strong>{options?.providerLabel ?? '当前 AI 服务'}</strong> 发送 <strong>{images.length} 张图片</strong>（共 {formatImageSize(totalImageBytes)}）以及你的问题。</p>
        <p>只有点击“确认发送”后才会发起网络请求；取消不会发送，问题、图片和草稿都会保留。图片只用于本次请求，不会保存到案件证据、备份、数据库或日志中。</p>
        <div className="form-actions assistant-send-confirm-actions">
          <button type="button" className="secondary-button" onClick={() => setConfirmOpen(false)}>取消</button>
          <button type="button" className="primary-button" onClick={confirmImageSend}>确认发送</button>
        </div>
      </div>
    </div>, document.body)}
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
        : <div className="assistant-message-text">{parts.map((part, index) => {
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
        })}</div>}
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
