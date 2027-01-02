import { type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, RefreshCw, Square, X } from 'lucide-react';
import type {
  CaseSummaryDraft,
  SummaryCitation,
  SummaryConflict,
  SummaryOptions,
  SummaryPreview,
  SummarySelectionInput,
  SummarySource
} from '../../shared/ai';
import { CustomSelect } from '../components/custom-select';
import { scrollBehavior } from '../components/motion';
import { useModalFocusTrap } from '../components/use-modal-focus-trap';
import { CitationTrigger, type CitationCardData } from '../components/citation-card';
import { IconTooltipButton } from '../components/icon-tooltip';

const COPY_FEEDBACK_MS = 1800;

interface CaseSummaryDialogProps {
  caseId: string;
  open: boolean;
  onClose(): void;
  onOpenSource(citation: SummaryCitation): void;
  onResultAvailability(available: boolean): void;
}

type SelectionState = { fields: string[]; documentIds: string[]; evidenceIds: string[] };

function createRequestId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function CaseSummaryDialog({ caseId, open, onClose, onOpenSource, onResultAvailability }: CaseSummaryDialogProps): ReactElement | null {
  const [options, setOptions] = useState<SummaryOptions>();
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [selection, setSelection] = useState<SelectionState>({ fields: [], documentIds: [], evidenceIds: [] });
  const [model, setModel] = useState('');
  const [preview, setPreview] = useState<SummaryPreview>();
  const [preparing, setPreparing] = useState(false);
  const [previewError, setPreviewError] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<CaseSummaryDraft>();
  const [generating, setGenerating] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const [stopped, setStopped] = useState<string>();
  const [copied, setCopied] = useState(false);
  const loadedCase = useRef<string | undefined>(undefined);
  const previewSeq = useRef(0);
  const generatingRef = useRef(false);
  const requestIdRef = useRef<string | undefined>(undefined);
  const startedAtRef = useRef(0);
  const resultRef = useRef<CaseSummaryDraft | undefined>(undefined);
  resultRef.current = result;
  const stopRef = useRef<() => void>(() => undefined);
  const dialogRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const savedScrollRef = useRef(0);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const copyTimerRef = useRef<number | undefined>(undefined);
  const optionsRef = useRef<SummaryOptions | undefined>(undefined);
  optionsRef.current = options;
  const onResultAvailabilityRef = useRef(onResultAvailability);
  onResultAvailabilityRef.current = onResultAvailability;
  const scrollGuardRef = useRef(false);
  useModalFocusTrap(dialogRef, open);

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== undefined) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = undefined;
    }
  }, []);
  useEffect(() => () => clearCopyTimer(), [clearCopyTimer]);

  // 重新打开并已有缓存内容时，在浏览器绘制前同步恢复阅读位置，避免先闪到顶部。
  useLayoutEffect(() => {
    if (!open || loading) return undefined;
    const body = bodyRef.current;
    if (!body) return undefined;
    const target = savedScrollRef.current;
    if (target <= 0) return undefined;
    scrollGuardRef.current = true;
    body.scrollTop = target;
    let innerFrame = 0;
    const frame = window.requestAnimationFrame(() => {
      if (bodyRef.current) bodyRef.current.scrollTop = savedScrollRef.current;
      innerFrame = window.requestAnimationFrame(() => { scrollGuardRef.current = false; });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (innerFrame) window.cancelAnimationFrame(innerFrame);
    };
  }, [open, loading, refreshing]);

  useEffect(() => {
    if (!open) scrollGuardRef.current = false;
  }, [open]);

  const loadOptions = useCallback(async (targetCaseId: string) => {
    const hasCached = loadedCase.current === targetCaseId && Boolean(optionsRef.current);
    if (hasCached) setRefreshing(true);
    else setLoading(true);
    setLoadError(undefined);
    try {
      const next = await window.lawyerWorkbench.ai.summaryOptions(targetCaseId);
      setOptions(next);
      if (loadedCase.current !== targetCaseId) {
        loadedCase.current = targetCaseId;
        setSelection({ fields: next.fields.filter((field) => field.defaultSelected).map((field) => field.key), documentIds: [], evidenceIds: [] });
        setModel(next.defaultModel);
        setResult(undefined); onResultAvailabilityRef.current(false);
      } else {
        setModel((current) => next.models.some((item) => item.value === current) ? current : next.defaultModel);
        setSelection((current) => {
          const fields = current.fields.filter((key) => next.fields.some((field) => field.key === key && field.selectable));
          const documentIds = current.documentIds.filter((id) => next.documents.some((document) => document.id === id && document.readable));
          const evidenceIds = current.evidenceIds.filter((id) => next.evidence.some((item) => item.id === id));
          if (fields.length === current.fields.length && documentIds.length === current.documentIds.length && evidenceIds.length === current.evidenceIds.length) return current;
          return { fields, documentIds, evidenceIds };
        });
      }
    } catch (reason) {
      setLoadError(readMessage(reason, '案件材料列表加载失败，请稍后重试。'));
    } finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => {
    setOptions(undefined); setSelection({ fields: [], documentIds: [], evidenceIds: [] }); setModel('');
    setPreview(undefined); setConfirmed(false); setResult(undefined); setError(undefined); setStopped(undefined);
    setRefreshing(false);
    clearCopyTimer(); setCopied(false);
    loadedCase.current = undefined;
    onResultAvailabilityRef.current(false);
  }, [caseId, clearCopyTimer]);

  useEffect(() => {
    savedScrollRef.current = 0;
  }, [caseId]);

  useEffect(() => {
    if (!open) return;
    void loadOptions(caseId);
  }, [open, caseId, loadOptions]);

  const hasSelection = selection.fields.length + selection.documentIds.length + selection.evidenceIds.length > 0;

  useEffect(() => {
    if (!open) return undefined;
    setConfirmed(false); setPreviewError(undefined); setError(undefined); setStopped(undefined);
    if (!options || !model || !hasSelection) {
      setPreparing(false);
      if (options && !hasSelection) setPreviewError('请至少选择一项案件字段或可读取的文本材料。');
      return undefined;
    }
    const seq = ++previewSeq.current;
    setPreparing(true);
    const timer = window.setTimeout(() => {
      const input: SummarySelectionInput = {
        caseId, model: model as SummarySelectionInput['model'],
        fields: selection.fields as SummarySelectionInput['fields'],
        documentIds: selection.documentIds, evidenceIds: selection.evidenceIds
      };
      void window.lawyerWorkbench.ai.prepareSummary(input).then((response) => {
        if (seq !== previewSeq.current) return;
        setPreview(response.preview ?? undefined);
        if (!response.preview) setPreviewError('未生成可发送内容，请检查所选材料。');
      }).catch((reason) => {
        if (seq !== previewSeq.current) return;
        setPreview(undefined);
        setPreviewError(readMessage(reason, '发送预览生成失败，请重新选择材料。'));
      }).finally(() => { if (seq === previewSeq.current) setPreparing(false); });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, options, model, hasSelection, caseId, selection]);

  const changeSelection = (updater: (current: SelectionState) => SelectionState) => {
    if (generatingRef.current) return;
    clearCopyTimer();
    setConfirmed(false); setError(undefined); setStopped(undefined); setCopied(false);
    if (resultRef.current) { setResult(undefined); onResultAvailability(false); }
    setSelection(updater);
  };
  const toggleField = (key: string, checked: boolean) => changeSelection((current) => ({ ...current, fields: checked ? [...new Set([...current.fields, key])] : current.fields.filter((value) => value !== key) }));
  const toggleDocument = (id: string, checked: boolean) => changeSelection((current) => ({ ...current, documentIds: checked ? [...new Set([...current.documentIds, id])] : current.documentIds.filter((value) => value !== id) }));
  const toggleEvidence = (id: string, checked: boolean) => changeSelection((current) => ({ ...current, evidenceIds: checked ? [...new Set([...current.evidenceIds, id])] : current.evidenceIds.filter((value) => value !== id) }));

  const changeModel = (next: string) => {
    if (generatingRef.current) return;
    clearCopyTimer();
    setConfirmed(false); setError(undefined); setStopped(undefined); setCopied(false);
    if (resultRef.current) { setResult(undefined); onResultAvailability(false); }
    setModel(next);
  };

  const stop = () => {
    const requestId = requestIdRef.current;
    if (!requestId || stopping) return;
    // 防止双击“确认并发送”时第二下误触刚切换出的“停止生成”。
    if (Date.now() - startedAtRef.current < 450) return;
    setStopping(true);
    void window.lawyerWorkbench.ai.cancelSummary(requestId).catch(() => undefined);
  };
  stopRef.current = stop;

  const generate = async () => {
    if (generatingRef.current) return;
    if (!preview || !confirmed || !options?.configured) return;
    generatingRef.current = true;
    startedAtRef.current = Date.now();
    clearCopyTimer();
    setGenerating(true); setStopping(false); setError(undefined); setStopped(undefined); setCopied(false);
    setResult(undefined); onResultAvailability(false);
    const requestId = createRequestId();
    requestIdRef.current = requestId;
    try {
      const response = await window.lawyerWorkbench.ai.generateSummary({
        caseId, model: preview.model, fields: selection.fields as SummarySelectionInput['fields'],
        documentIds: selection.documentIds, evidenceIds: selection.evidenceIds,
        contentHash: preview.contentHash, requestId
      });
      if (response.ok && response.result) {
        setResult(response.result); onResultAvailability(true);
      } else if (response.error?.category === 'cancelled') {
        setStopped(response.error.message || '已停止生成，选择已保留。');
      } else {
        setError(response.error?.message ?? '生成失败，选择已保留，请重试。');
      }
    } catch {
      setError('生成请求失败，选择已保留，请重试。');
    } finally {
      generatingRef.current = false;
      requestIdRef.current = undefined;
      setGenerating(false); setStopping(false);
    }
  };

  const requestClose = () => {
    if (generatingRef.current) stopRef.current();
    onClose();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      event.stopPropagation();
      requestCloseRef.current();
      return;
    }
    event.stopPropagation();
  };

  const markCopied = () => {
    setCopied(true);
    clearCopyTimer();
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = undefined;
      setCopied(false);
    }, COPY_FEEDBACK_MS);
  };

  const copyResult = async () => {
    if (!result) return;
    const text = formatCopyText(result);
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else fallbackCopy(text);
      markCopied();
    } catch {
      try { fallbackCopy(text); markCopied(); } catch {
        clearCopyTimer();
        setCopied(false);
        setError('复制失败，请手动选择摘要文本复制。');
      }
    }
  };

  const jumpToResult = () => {
    const heading = resultHeadingRef.current;
    if (!heading) return;
    heading.scrollIntoView?.({ block: 'start', behavior: scrollBehavior() });
    heading.focus({ preventScroll: true });
  };

  const completionCounts = result ? {
    known: result.knownFacts.length,
    dates: result.keyDates.length,
    unverified: result.unverified.length,
    conflicts: result.conflicts.length
  } : undefined;
  const completionSummary = completionCounts
    ? `已知事实 ${completionCounts.known} 项，关键日期 ${completionCounts.dates} 项，待核实 ${completionCounts.unverified} 项，材料分歧 ${completionCounts.conflicts} 项。`
    : '';
  const summaryAnnouncement = generating
    ? `正在请求 ${options?.providerLabel ?? 'AI 服务'} 生成摘要草稿，请稍候。`
    : result
      ? `摘要已生成：${completionSummary}`
      : stopped ?? '';

  if (!open) return null;
  return <div className="summary-dialog-backdrop" role="presentation">
    <section ref={dialogRef} className="summary-dialog" role="dialog" aria-modal="true" aria-label="生成案件摘要" tabIndex={-1} onKeyDown={onDialogKeyDown}>
      <header className="summary-dialog-heading">
        <div><p className="eyebrow">{options?.providerLabel ?? 'AI 服务'} 摘要草稿</p><h2>生成案件摘要</h2><small>{options?.caseName ?? '当前案件'}{refreshing ? ' · 正在刷新材料…' : ''}</small></div>
        <IconTooltipButton className="icon-button" label="关闭案件摘要" onClick={requestClose}><X size={18} /></IconTooltipButton>
      </header>
      <p className="sr-only" role="status">{summaryAnnouncement}</p>
      <div className="summary-dialog-body" ref={bodyRef} onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        if (scrollGuardRef.current && savedScrollRef.current > 0 && top === 0) return;
        savedScrollRef.current = top;
      }}>
        {loading && !options && <p className="table-message">正在读取本案材料...</p>}
        {loadError && <p className="form-error" role="alert">{loadError}</p>}
        {options && <>
          {!options.configured && <p className="form-error" role="alert">尚未配置 {options.providerLabel} API Key。请先到「设置」填写并测试连接；当前可以查看发送预览，但不能发送。</p>}
          <section className="summary-pick">
            <div className="summary-pick-heading"><h3>1. 选择本案字段和材料</h3><small>只有勾选内容才会进入发送预览</small></div>
            <div className="summary-option-group">
              <h4>案件字段</h4>
              <div className="summary-check-grid">
                {options.fields.map((field) => <label key={field.key} className={`summary-check${field.selectable ? '' : ' disabled'}`}>
                  <input type="checkbox" checked={selection.fields.includes(field.key)} disabled={!field.selectable || generating} onChange={(event) => toggleField(field.key, event.target.checked)} />
                  <span><strong>{field.label}</strong><small>{field.selectable ? snippet(field.value, 90) : '未填写，不发送'}</small></span>
                </label>)}
              </div>
            </div>
            <div className="summary-option-group">
              <h4>可读取的文书</h4>
              {options.documents.length === 0 ? <p className="subtle-empty">本案暂无文书</p> : <div className="summary-check-list">
                {options.documents.map((document) => <label key={document.id} className={`summary-check${document.readable ? '' : ' disabled'}`}>
                  <input type="checkbox" checked={selection.documentIds.includes(document.id)} disabled={!document.readable || generating} onChange={(event) => toggleDocument(document.id, event.target.checked)} />
                  <span><strong>{document.title}</strong><small>{document.documentType}{document.documentDate ? ` · ${document.documentDate}` : ''}{document.readable ? ' · 可读取文本' : ` · ${document.reason ?? '不可读取'}`}</small></span>
                </label>)}
              </div>}
            </div>
            <div className="summary-option-group">
              <h4>证据记录</h4>
              {options.evidence.length === 0 ? <p className="subtle-empty">本案暂无证据记录</p> : <div className="summary-check-list">
                {options.evidence.map((item) => <label key={item.id} className="summary-check">
                  <input type="checkbox" checked={selection.evidenceIds.includes(item.id)} disabled={generating} onChange={(event) => toggleEvidence(item.id, event.target.checked)} />
                  <span><strong>{item.title}</strong><small>{item.evidenceType}{item.source ? ` · ${item.source}` : ''}{item.description ? ` · ${snippet(item.description, 70)}` : ''}</small></span>
                </label>)}
              </div>}
            </div>
            <div className="summary-model-row">
              <label className="field">本次模型
                <CustomSelect aria-label="摘要模型" value={model} disabled={generating} options={options.models.map((item) => ({ value: item.value, label: item.label }))} onChange={changeModel} />
              </label>
              <span className="subtle-empty">改变材料或模型会立即生成新的发送预览，必须重新确认。</span>
            </div>
          </section>

          <section className="summary-preview">
            <div className="summary-pick-heading"><h3>2. 核对接收方与完整发送内容</h3></div>
            {preparing && <p className="table-message" role="status">{preview ? '正在更新发送预览…' : '正在生成发送预览…'}</p>}
            {previewError && <p className="form-error" role="alert">{previewError}</p>}
            {preview && <>
              <dl className="summary-receiver">
                <div><dt>接收方</dt><dd data-receiver>{preview.providerLabel}<small>{preview.endpoint}</small></dd></div>
                <div><dt>模型</dt><dd data-preview-model>{preview.model}</dd></div>
                <div><dt>本地来源</dt><dd>{preview.sources.length} 项（编号 1–{preview.sources.length}）</dd></div>
              </dl>
              <div className="summary-send-content" aria-label="完整发送内容">
                <h4>系统指令</h4><pre>{preview.systemPrompt}</pre>
                <h4>发送内容</h4><pre data-send-content>{preview.userPrompt}</pre>
              </div>
              <label className="summary-confirm-check">
                <input type="checkbox" checked={confirmed} disabled={generating || preparing || !options.configured} onChange={(event) => setConfirmed(event.target.checked)} />
                <span>我已核对接收方、模型和以上完整发送内容，确认发送</span>
              </label>
            </>}
          </section>

          <section className="summary-result">
            {generating && <p className="operation-feedback">正在请求 {options?.providerLabel ?? '当前生效厂商'} 生成摘要草稿，请稍候。可随时停止，不会写回案件。</p>}
            {stopped && <p className="operation-feedback">{stopped}</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            {result && <>
              <div className="ai-draft-banner" role="note"><strong>{result.disclaimer}</strong><span>结果仅显示为草稿，不会自动写回案件；引用编号仅来自本次实际发送的来源。</span></div>
              <h3 ref={resultHeadingRef} tabIndex={-1} className="summary-result-title">摘要结果</h3>
              <p className="summary-completion">{completionSummary}</p>
              <div className="summary-result-toolbar">
                <span className="subtle">模型：{result.model} · 生成了 {result.sources.length} 项来源中的可核对草稿</span>
                <button type="button" className="secondary-button" onClick={() => void copyResult()}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} {copied ? '已复制' : '复制摘要'}</button>
              </div>
              <SummaryResultView result={result} caseName={options?.caseName ?? '当前案件'} onOpenSource={onOpenSource} />
            </>}
            {!result && !generating && !stopped && !error && <p className="subtle-empty">生成完成后，摘要草稿会显示在这里。</p>}
          </section>
        </>}
      </div>
      {!loading && options && preview && <footer className="summary-dialog-footer">
        <div className="summary-dialog-footer-actions">
          {result && <button type="button" className="secondary-button" onClick={jumpToResult}>查看结果</button>}
          {generating
            ? <button type="button" className="danger-button" disabled={stopping} onClick={stop}><Square size={14} /> {stopping ? '正在停止…' : '停止生成'}</button>
            : <button type="button" className="primary-button" disabled={!confirmed || preparing || !options.configured} onClick={() => void generate()}><RefreshCw size={15} /> 确认并发送</button>}
          <button type="button" className="secondary-button" disabled={generating} onClick={requestClose}>取消</button>
        </div>
      </footer>}
    </section>
  </div>;
}

function summarySourceCard(source: SummarySource, caseName: string): CitationCardData {
  const typeLabel = source.kind === 'field' ? '案件字段' : source.kind === 'document' ? '文书' : '证据';
  const title = source.kind === 'field'
    ? source.label
    : source.label.replace(/^(文书|证据)《/, '').replace(/》$/, '').trim() || source.label;
  return {
    typeLabel,
    title,
    caseName,
    locator: source.kind === 'field' ? source.label : null,
    excerpt: source.preview
  };
}

function SummaryResultView({ result, caseName, onOpenSource }: { result: CaseSummaryDraft; caseName: string; onOpenSource(citation: SummaryCitation): void }): ReactElement {
  const hasKnown = result.knownFacts.length > 0 || result.conflicts.length > 0;
  const sourceByNumber = new Map(result.sources.map((source) => [source.number, source]));
  return <div className="summary-result-content">
    {hasKnown && <section className="summary-block">
      <h3>已知事实</h3>
      {result.conflicts.length > 0 && <div className="summary-conflicts">
        <h4>材料分歧（并列核对，不合并）</h4>
        {result.conflicts.map((conflict, index) => <ConflictCard key={`${conflict.topic}-${index}`} conflict={conflict} caseName={caseName} sources={sourceByNumber} onOpenSource={onOpenSource} />)}
      </div>}
      {result.knownFacts.length > 0 && <ul className="summary-statements">
        {result.knownFacts.map((fact, index) => <li key={`fact-${index}`}><p>{fact.text}</p><CitationButtons citations={fact.citations} caseName={caseName} sources={sourceByNumber} onOpenSource={onOpenSource} /></li>)}
      </ul>}
    </section>}
    {result.keyDates.length > 0 && <section className="summary-block">
      <h3>关键时间</h3>
      <ul className="summary-statements">
        {result.keyDates.map((item, index) => <li key={`date-${index}`}>
          <p><time className="summary-date">{item.date}</time> {item.text}</p>
          <CitationButtons citations={item.citations} caseName={caseName} sources={sourceByNumber} onOpenSource={onOpenSource} />
        </li>)}
      </ul>
    </section>}
    {result.unverified.length > 0 && <section className="summary-block">
      <h3>待核实事项</h3>
      <ul className="summary-statements">
        {result.unverified.map((item, index) => <li key={`verify-${index}`}>
          <p><span className="verify-badge">待核实</span> {item.text}</p>
          {item.note && <small className="summary-note">{item.note}</small>}
          <CitationButtons citations={item.citations} caseName={caseName} sources={sourceByNumber} onOpenSource={onOpenSource} />
        </li>)}
      </ul>
    </section>}
    {result.legalBasis.length > 0 && <section className="summary-block summary-legal">
      <h3>法律依据（非案件材料来源）</h3>
      <p className="summary-note">以下为 AI 推理提示，未经核实；与案件材料来源分开列出，不提供案件原文跳转。</p>
      <ul className="summary-statements">{result.legalBasis.map((item, index) => <li key={`legal-${index}`}><p>{item}</p><span className="verify-badge">待核实</span></li>)}</ul>
    </section>}
    <details className="summary-source-legend">
      <summary>本次发送来源编号（{result.sources.length} 项，只有这些编号可点回原文）</summary>
      <ol>{result.sources.map((source) => <li key={source.number}>
        <CitationTrigger
          card={summarySourceCard(source, caseName)}
          className="source-link"
          resetKey={`${result.generatedAt}-${source.key}-${source.number}`}
          onActivate={() => onOpenSource({ number: source.number, key: source.key, kind: source.kind, targetId: source.targetId, ...(source.field ? { field: source.field } : {}), label: source.label })}
        >来源 {source.number} · {source.label}</CitationTrigger>
        <small>{source.preview}</small>
      </li>)}</ol>
    </details>
  </div>;
}

function ConflictCard({ conflict, caseName, sources, onOpenSource }: { conflict: SummaryConflict; caseName: string; sources: Map<number, SummarySource>; onOpenSource(citation: SummaryCitation): void }): ReactElement {
  return <article className="summary-conflict-card">
    <header><strong>{conflict.topic}</strong>{conflict.needsVerification && <span className="verify-badge">有待核实项</span>}</header>
    <div className="summary-conflict-positions">
      {conflict.positions.map((position, index) => <div key={index} className="summary-conflict-position">
        <p>{position.text}</p>
        {position.needsVerification && <><span className="verify-badge">待核实</span>{position.note && <small className="summary-note">{position.note}</small>}</>}
        <CitationButtons citations={position.citations} caseName={caseName} sources={sources} onOpenSource={onOpenSource} />
      </div>)}
    </div>
  </article>;
}

function CitationButtons({ citations, caseName, sources, onOpenSource }: { citations: SummaryCitation[]; caseName: string; sources: Map<number, SummarySource>; onOpenSource(citation: SummaryCitation): void }): ReactElement | null {
  if (citations.length === 0) return null;
  return <span className="summary-citations">{citations.map((citation) => {
    const source = sources.get(citation.number);
    if (!source || source.key !== citation.key) {
      return <span key={`${citation.number}-${citation.key}`} className="assistant-unverified">来源 {citation.number} · {citation.label} · 待核实</span>;
    }
    return <CitationTrigger
      key={`${citation.number}-${citation.key}`}
      card={summarySourceCard(source, caseName)}
      className="source-link"
      resetKey={`${caseName}-${source.key}-${source.number}`}
      onActivate={() => onOpenSource(citation)}
    >来源 {citation.number} · {citation.label}</CitationTrigger>;
  })}</span>;
}

function snippet(value: string, maxLength: number): string {
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}…` : compact;
}

function readMessage(reason: unknown, fallback: string): string {
  if (reason instanceof Error && reason.message) {
    const cleaned = reason.message.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '').trim();
    if (cleaned) return cleaned;
  }
  return fallback;
}

function formatCopyText(result: CaseSummaryDraft): string {
  const lines: string[] = [result.disclaimer, `模型：${result.model}`, `生成时间：${result.generatedAt}`, ''];
  if (result.conflicts.length > 0) {
    lines.push('【材料分歧（并列核对）】');
    for (const conflict of result.conflicts) {
      lines.push(`${conflict.topic}${conflict.needsVerification ? '（含待核实项）' : ''}`);
      for (const position of conflict.positions) lines.push(`- ${position.text}${citationText(position.citations)}${position.needsVerification ? ' [待核实]' : ''}`);
    }
    lines.push('');
  }
  if (result.knownFacts.length > 0) {
    lines.push('【已知事实】');
    for (const fact of result.knownFacts) lines.push(`- ${fact.text}${citationText(fact.citations)}`);
    lines.push('');
  }
  if (result.keyDates.length > 0) {
    lines.push('【关键时间】');
    for (const item of result.keyDates) lines.push(`- ${item.date}：${item.text}${citationText(item.citations)}`);
    lines.push('');
  }
  if (result.unverified.length > 0) {
    lines.push('【待核实事项】');
    for (const item of result.unverified) lines.push(`- [待核实] ${item.text}${item.note ? `（${item.note}）` : ''}${citationText(item.citations)}`);
    lines.push('');
  }
  if (result.legalBasis.length > 0) {
    lines.push('【法律依据（非案件材料来源，需人工核实）】');
    for (const item of result.legalBasis) lines.push(`- ${item}`);
    lines.push('');
  }
  lines.push('【本次发送来源编号】');
  for (const source of result.sources) lines.push(`[${source.number}] ${source.label}`);
  return lines.join('\n');
}
function citationText(citations: SummaryCitation[]): string { return citations.length ? ` ${citations.map((citation) => `[来源 ${citation.number}]`).join(' ')}` : ''; }

function fallbackCopy(text: string): void {
  const textarea = document.createElement('textarea');
  textarea.value = text; textarea.style.position = 'fixed'; textarea.style.opacity = '0';
  document.body.appendChild(textarea); textarea.select();
  try { if (!document.execCommand('copy')) throw new Error('copy-failed'); }
  finally { textarea.remove(); }
}