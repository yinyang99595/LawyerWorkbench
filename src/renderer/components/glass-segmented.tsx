import { type CSSProperties, type ReactElement } from 'react';
import { Check } from 'lucide-react';

export interface GlassSegmentedOption<T extends string> {
  value: T;
  label: string;
  title?: string;
  disabled?: boolean;
}

interface GlassSegmentedProps<T extends string> {
  value: T;
  options: ReadonlyArray<GlassSegmentedOption<T>>;
  onChange(next: T): void;
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
}

/**
 * 液态玻璃分段控件：带独立滑动胶囊（滑块）与选中勾选标记。
 * 选中态同时由滑块形状/描边/勾选图标与文字字重表达，不只依赖颜色；
 * 支持键盘（原生按钮 Tab / Enter / Space），减少动效与透明降级由 CSS 令牌与媒体查询接管。
 */
export function GlassSegmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
  disabled = false
}: GlassSegmentedProps<T>): ReactElement {
  const activeIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const style = {
    '--seg-index': activeIndex,
    '--seg-count': Math.max(1, options.length)
  } as CSSProperties;
  return <div
    className={`glass-segmented${className ? ` ${className}` : ''}`}
    role="group"
    aria-label={ariaLabel}
    data-glass-surface="segmented"
    style={style}
  >
    <span className="glass-segmented-thumb" aria-hidden="true" />
    {options.map((option) => {
      const selected = option.value === value;
      return <button
        key={option.value}
        type="button"
        className="glass-segment"
        aria-pressed={selected}
        title={option.title}
        disabled={disabled || option.disabled}
        onClick={() => { if (!selected) onChange(option.value); }}
      >
        <Check size={12} aria-hidden="true" className="glass-segment-check" />
        <span className="glass-segment-label">{option.label}</span>
      </button>;
    })}
  </div>;
}
