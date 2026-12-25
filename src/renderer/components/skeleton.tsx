/* eslint-disable react-refresh/only-export-components */
import { type ReactElement, useEffect, useState } from 'react';

/**
 * 骨架屏延迟 150ms 再出现:快请求直接呈现结果,慢请求才有等待反馈,
 * 避免每次都闪一下"正在加载…"文字。
 */
export function useDelayedLoading(loading: boolean, delay = 150): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!loading) { setVisible(false); return undefined; }
    const timer = window.setTimeout(() => setVisible(true), delay);
    return () => window.clearTimeout(timer);
  }, [loading, delay]);
  return loading && visible;
}

interface SkeletonListProps {
  rows?: number;
  /** rail:案件卡片骨架;table:表格行骨架;plain:两行文字骨架 */
  variant?: 'rail' | 'table' | 'plain';
}

/** 与目标布局同构的轻量骨架屏。 */
export function SkeletonList({ rows = 5, variant = 'rail' }: SkeletonListProps): ReactElement {
  return <div className={`skeleton-list skeleton-${variant}`} aria-hidden="true">
    {Array.from({ length: rows }, (_, index) => <div className="skeleton-block" key={index}>
      <div className="skeleton-line medium" />
      {variant === 'rail' && <div className="skeleton-line short" />}
      {variant === 'table' && <div className="skeleton-line short" />}
    </div>)}
  </div>;
}

/** 加载中的屏幕阅读器播报(视觉上不占位)。 */
export function LoadingAnnouncement({ message }: { message: string }): ReactElement {
  return <p className="sr-only" role="status">{message}</p>;
}
