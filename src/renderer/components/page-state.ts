import { createContext, useContext, useLayoutEffect, useState } from 'react';

export const PageState = createContext<Map<string, unknown> | null>(null);

// Only UI parameters live in a history entry. Records are fetched on every mount.
export function usePageState<T>(key: string, initial: T) {
  const page = useContext(PageState);
  const state = useState<T>(() => page?.has(key) ? page.get(key) as T : initial);
  const [value] = state;
  useLayoutEffect(() => { page?.set(key, value); }, [page, key, value]);
  return state;
}

export function usePageScroll(page: Map<string, unknown>) {
  useLayoutEffect(() => {
    const root = document.scrollingElement ?? document.documentElement;
    const y = Number(page.get('scroll') ?? 0);
    const tableY = Number(page.get('tableScroll') ?? 0);
    const observer = new MutationObserver(() => restore());
    function restore() {
      root.scrollTop = y;
      const table = document.querySelector('.case-table-wrap');
      if (table && tableY) table.scrollTop = tableY;
      if (root.scrollTop >= y && (!tableY || table)) observer.disconnect();
    }
    observer.observe(document.body, { childList: true, subtree: true });
    restore();
    const stop = () => observer.disconnect();
    window.addEventListener('wheel', stop);
    return () => {
      stop();
      window.removeEventListener('wheel', stop);
    };
  }, [page]);
}
