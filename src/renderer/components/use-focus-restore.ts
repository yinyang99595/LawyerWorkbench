import { useEffect, useRef } from 'react';

/**
 * 浮层关闭后把焦点返还给打开它的触发元素(若仍在文档中)。
 * 条件渲染的浮层直接调用即可(挂载=打开,卸载=关闭);
 * 常驻挂载、以 open 属性切换的浮层传入 active。
 */
export function useFocusRestoreOnClose(active = true): void {
  const previousRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!active) return;
    previousRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const previous = previousRef.current;
      previousRef.current = null;
      if (previous && previous.isConnected && typeof previous.focus === 'function') previous.focus();
    };
  }, [active]);
}