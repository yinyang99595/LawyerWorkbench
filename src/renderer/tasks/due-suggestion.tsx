import { type ReactElement, useMemo, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { suggestDueDate } from './date-suggestion';

interface DueSuggestionProps {
  /** 正在书写的任务原文 */
  text: string;
  /** 已确认的截止日期 YYYY-MM-DD；空串表示不设期限 */
  value: string;
  onChange(next: string): void;
  /** 自定义日期输入框的无障碍名称 */
  inputLabel?: string;
  /** 文本里没有日期时也提供「设截止日期」入口（案件任务页保留原有手设期限能力） */
  allowManual?: boolean;
  disabled?: boolean;
}

/**
 * 提交前日期建议：显示「设为截止日期：周五（1月2日）」，可先采用、修改或忽略。
 * 未采用时不写入截止日期，也不追问。
 */
export function DueSuggestion({ text, value, onChange, inputLabel = '截止日期', allowManual, disabled }: DueSuggestionProps): ReactElement | null {
  const suggestion = useMemo(() => suggestDueDate(text, new Date()), [text]);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  if (value && !editing) {
    return <span className="due-suggestion confirmed" role="status">
      <CalendarPlus size={14} aria-hidden="true" />
      <span>截止日期：<strong>{value}</strong></span>
      <button type="button" className="text-button" disabled={disabled} onClick={() => setEditing(true)}>修改</button>
      <button type="button" className="text-button" disabled={disabled} onClick={() => { onChange(''); setEditing(false); }}>清除</button>
    </span>;
  }

  if (editing) {
    return <span className="due-suggestion editing">
      <label className="due-suggestion-date">{inputLabel}
        <input type="date" aria-label={inputLabel} disabled={disabled} value={value} onChange={(event) => { onChange(event.target.value); setEditing(false); }} />
      </label>
      <button type="button" className="text-button" disabled={disabled} onClick={() => setEditing(false)}>收起</button>
    </span>;
  }

  if (!suggestion || dismissedFor === text) {
    if (!allowManual || !text.trim()) return null;
    return <span className="due-suggestion">
      <button type="button" className="text-button" disabled={disabled} onClick={() => setEditing(true)}>设截止日期</button>
    </span>;
  }
  return <span className="due-suggestion">
    <button type="button" className="due-suggestion-adopt" disabled={disabled} onClick={() => { onChange(suggestion.date); setEditing(false); }}>
      <CalendarPlus size={14} aria-hidden="true" /> 设为截止日期：{suggestion.label}
    </button>
    <button type="button" className="text-button" disabled={disabled} onClick={() => setEditing(true)}>修改</button>
    <button type="button" className="text-button" disabled={disabled} onClick={() => setDismissedFor(text)}>忽略</button>
  </span>;
}