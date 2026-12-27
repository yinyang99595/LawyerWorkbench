import { type KeyboardEvent as ReactKeyboardEvent, type ReactElement, useEffect, useRef, useState } from 'react';
import { toActionableMessage } from '../../shared/errors';
import { useDirtyRegistration } from '../components/unsaved-changes-guard';
import { CustomDatePicker } from '../components/custom-date-picker';
import { Spinner } from '../components/spinner';

interface InlineFieldProps {
  label: string;
  value: string | null;
  type?: 'text' | 'date' | 'multiline' | 'title';
  display?: (value: string) => string;
  /** 抛出带用户可读信息的错误即视为失败;成功后父组件应更新 value。 */
  onSave(next: string): Promise<void>;
  /** 可选的写入后刷新步骤;失败时进入"写入成功但刷新失败"状态,不清除已保存的值。 */
  refresh?: () => Promise<void>;
}

/**
 * 写入状态机:待修改 → 保存中 → 已保存 →(失败) 保存失败 / 写入成功但刷新失败。
 * 每一态都在界面上有明确文字,不依赖颜色单独表意。
 */
type Phase = 'idle' | 'dirty' | 'saving' | 'saved' | 'failed' | 'stale';

export function InlineField({ label, value, type = 'text', display, onSave, refresh }: InlineFieldProps): ReactElement {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [failureMessage, setFailureMessage] = useState('');
  const [staleMessage, setStaleMessage] = useState('');
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const savedTimer = useRef<number | undefined>(undefined);
  const scrollRef = useRef(0);

  const dirty = editing && draft !== (value ?? '');
  useDirtyRegistration({
    id: `case-inline:${label}`,
    dirty,
    saving: phase === 'saving',
    getSaving: () => phase === 'saving',
    onDiscard: () => { setEditing(false); setDraft(''); setPhase('idle'); setFailureMessage(''); setStaleMessage(''); }
  });

  useEffect(() => {
    if (!editing) return;
    setDraft(value ?? '');
    setPhase('idle');
    setFailureMessage('');
    setStaleMessage('');
    requestAnimationFrame(() => {
      const target = type === 'date'
        ? editorRef.current?.querySelector<HTMLInputElement>('.custom-date-input') ?? null
        : inputRef.current;
      target?.focus();
      target?.select?.();
    });
    // 仅在进入编辑时载入当前值;保存期间 value 变化不应打断输入。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  useEffect(() => () => { if (savedTimer.current) window.clearTimeout(savedTimer.current); }, []);

  const restoreScroll = () => { window.scrollTo(0, scrollRef.current); };

  const start = () => {
    if (phase === 'saving') return;
    scrollRef.current = window.scrollY;
    setEditing(true);
  };
  const cancel = () => { setEditing(false); setDraft(''); setPhase('idle'); setFailureMessage(''); setStaleMessage(''); restoreScroll(); };

  const save = async () => {
    if (phase === 'saving') return;
    setPhase('saving'); setFailureMessage(''); setStaleMessage('');
    try {
      await onSave(draft);
      if (refresh) {
        try {
          await refresh();
        } catch {
          // 写入已经成功,只是刷新失败:保留已保存的值并给出黄色提示。
          setPhase('stale');
          setStaleMessage(toActionableMessage(undefined, '内容已保存,但最新数据未能刷新。请稍后重新载入核对。'));
          setEditing(false);
          restoreScroll();
          return;
        }
      }
      setPhase('saved'); setEditing(false);
      restoreScroll();
      if (savedTimer.current) window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setPhase('idle'), 1800);
    } catch (error) {
      // 保存失败:保留输入内容,给出可操作原因与一键重试。
      setPhase('failed');
      setFailureMessage(toActionableMessage(error, '保存失败,输入内容已保留。请检查后重试。'));
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); cancel(); return; }
    if (event.key !== 'Enter') return;
    if (type === 'multiline') return;
    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) { event.preventDefault(); return; }
    event.preventDefault();
    void save();
  };

  if (!editing) {
    const phaseNode = phase === 'saved'
      ? <span className="inline-phase saved" role="status">已保存</span>
      : phase === 'stale'
        ? <span className="inline-phase stale" role="status">已保存,刷新失败</span>
        : phase === 'dirty'
          ? <span className="inline-phase dirty" role="status">待修改</span>
          : null;
    return <div className="inline-field">
      <button type="button" className={type === 'title' ? 'inline-field-display title' : 'inline-field-display'} aria-label={'编辑' + label} onClick={start}>
        {display ? (value ? display(value) : '—') : (value ?? '—')}
      </button>
      {phaseNode}
      {phase === 'stale' && <p className="error-detail" role="alert">{staleMessage}</p>}
    </div>;
  }

  const shared = {
    'aria-label': '编辑' + label,
    value: draft,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft(event.target.value);
      setPhase((current) => current === 'failed' || current === 'idle' ? 'dirty' : current);
    },
    onKeyDown,
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd: () => { composing.current = false; }
  };

  return <div className="inline-field editing" ref={editorRef}>
    {type === 'date'
      ? <CustomDatePicker
          aria-label={'编辑' + label}
          value={draft}
          placeholder="选择日期"
          onChange={(next) => {
            setDraft(next);
            setPhase((current) => current === 'failed' || current === 'idle' ? 'dirty' : current);
          }}
        />
      : type === 'multiline'
        ? <textarea rows={4} {...shared} ref={(node) => { inputRef.current = node; }} />
        : <input type="text" {...shared} ref={(node) => { inputRef.current = node; }} />}
    <div className="inline-field-actions">
      <button type="button" className="primary-button" disabled={phase === 'saving'} onClick={() => void save()}>
        {phase === 'saving' ? <><Spinner label="正在保存" /> 正在保存…</> : phase === 'failed' ? '重试' : '保存'}
      </button>
      <button type="button" className="text-button" disabled={phase === 'saving'} onClick={cancel}>取消</button>
      {phase === 'saving' && <span role="status">正在保存…</span>}
      {phase === 'dirty' && <span className="inline-phase dirty" role="status">待修改</span>}
      {phase === 'failed' && <span className="form-error" role="alert">{failureMessage}</span>}
    </div>
  </div>;
}
