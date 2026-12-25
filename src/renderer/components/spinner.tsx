import { type ReactElement } from 'react';

/** 按钮内置微旋转指示器;减少动效模式下退化为静态环,文字仍说明当前状态。 */
export function Spinner({ label }: { label?: string }): ReactElement {
  return <span className="spinner" role="status" aria-label={label ?? '处理中'} aria-live="polite" />;
}
