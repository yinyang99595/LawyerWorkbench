import { type FocusEvent, type KeyboardEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react';

interface SimpleMenuOptions {
  /** 参与方向键移动的菜单项选择器（默认 role=menuitem 且未 aria-disabled）。 */
  itemSelector?: string;
}

export interface SimpleMenuController<Root extends HTMLElement = HTMLDivElement, Menu extends HTMLElement = HTMLDivElement> {
  open: boolean;
  close(restoreFocus?: boolean): void;
  toggle(): void;
  activeIndex: number;
  setActiveIndex(index: number): void;
  rootRef: RefObject<Root | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  menuRef: RefObject<Menu | null>;
  onRootKeyDown(event: KeyboardEvent<HTMLElement>): void;
  onRootBlur(event: FocusEvent<HTMLElement>): void;
}

/**
 * 简单菜单/按钮列表的统一点击外关闭、局部 Esc 优先、失焦关闭与方向键导航。
 * - 局部 Esc 在 document 捕获阶段拦截并 preventDefault/stopPropagation，避免全局
 *   use-shortcuts 的 Esc 再次点击触发器造成“刚关又开”。
 * - Esc 与点击菜单项后由调用方决定是否 close(true) 把焦点还给触发器。
 */
export function useSimpleMenu<Root extends HTMLElement = HTMLDivElement, Menu extends HTMLElement = HTMLDivElement>(
  options: SimpleMenuOptions = {}
): SimpleMenuController<Root, Menu> {
  const itemSelector = options.itemSelector ?? '[role="menuitem"]:not([aria-disabled="true"])';
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<Root>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<Menu>(null);
  const pendingFocusRef = useRef(false);
  const itemSelectorRef = useRef(itemSelector);
  itemSelectorRef.current = itemSelector;

  const setOpenBoth = useCallback((value: boolean) => {
    openRef.current = value;
    setOpen(value);
  }, []);

  const queryItems = useCallback((): HTMLElement[] => {
    const menu = menuRef.current;
    if (!menu) return [];
    return Array.from(menu.querySelectorAll<HTMLElement>(itemSelectorRef.current));
  }, []);

  const close = useCallback((restoreFocus = false) => {
    setOpenBoth(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, [setOpenBoth]);

  const toggle = useCallback(() => {
    if (openRef.current) {
      setOpenBoth(false);
      return;
    }
    pendingFocusRef.current = false;
    setActiveIndex(0);
    setOpenBoth(true);
  }, [setOpenBoth]);

  const openMenu = useCallback((focusFirst = false) => {
    pendingFocusRef.current = focusFirst;
    setActiveIndex(0);
    setOpenBoth(true);
  }, [setOpenBoth]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (rootRef.current && target && !rootRef.current.contains(target)) close(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, close]);

  useEffect(() => {
    if (!open || !pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    const items = queryItems();
    const target = items[0];
    target?.focus();
  }, [open, queryItems]);

  const onRootKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab') {
      // 不拦截浏览器默认 Tab 去向，只收起菜单，避免焦点悬空或丢到 body。
      close(false);
      return;
    }
    if (!openRef.current) {
      if (event.key === 'ArrowDown' && event.target === triggerRef.current) {
        event.preventDefault();
        openMenu(true);
      }
      return;
    }
    if (event.target === triggerRef.current && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      // 触发器上的方向键交给文档级局部 Esc 之外的逻辑：进入菜单项。
      event.preventDefault();
      const items = queryItems();
      const target = event.key === 'ArrowDown' ? items[0] : items[items.length - 1];
      if (target) {
        const index = items.indexOf(target);
        setActiveIndex(index);
        target.focus();
      }
      return;
    }
    const items = queryItems();
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = current < 0 ? 0 : (current + 1) % items.length;
      setActiveIndex(next);
      items[next]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const next = current <= 0 ? items.length - 1 : current - 1;
      setActiveIndex(next);
      items[next]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(items.length - 1);
      items[items.length - 1]?.focus();
    }
  }, [openMenu, queryItems, close]);

  const onRootBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget as Node | null;
    if (rootRef.current && next && rootRef.current.contains(next)) return;
    close(false);
  }, [close]);

  return {
    open,
    close,
    toggle,
    activeIndex,
    setActiveIndex,
    rootRef,
    triggerRef,
    menuRef,
    onRootKeyDown,
    onRootBlur
  };
}
