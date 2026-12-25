import { type RefObject, useEffect } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

function focusableWithin(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((element) => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true');
}

/**
 * 收集"背景"元素:从浮层容器逐级向上,把每一级祖先的兄弟节点标记为背景。
 * 祖先本身不标记,保证浮层子树仍然可聚焦。
 */
function collectBackground(container: HTMLElement): HTMLElement[] {
  const background: HTMLElement[] = [];
  let node: HTMLElement | null = container;
  while (node && node.parentElement) {
    const parent: HTMLElement = node.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling !== node && sibling instanceof HTMLElement) background.push(sibling);
    }
    node = parent;
    if (parent === document.body) break;
  }
  return background;
}

/**
 * 浮层焦点管理:初始焦点落入 + Tab 焦点陷阱 + 背景 inert。
 * 关闭时恢复焦点(与既有 useFocusRestoreOnClose 行为一致),并保留 Esc 返焦与滚动保持。
 */
export function useModalFocusTrap(containerRef: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    if (!active) return undefined;
    const container = containerRef.current;
    if (!container) return undefined;
    // 记录触发元素(此时尚未移动焦点,捕获到的仍是打开浮层的控件)。
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const background = collectBackground(container);
    for (const element of background) {
      element.setAttribute('inert', '');
      element.setAttribute('aria-hidden', 'true');
    }
    // 初始焦点延后到下一帧,避免抢在"捕获触发元素"之前改变 activeElement。
    const frame = window.requestAnimationFrame(() => {
      const target = focusableWithin(container)[0] ?? container;
      if (typeof target.focus === 'function') target.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = focusableWithin(container);
      if (!items.length) { event.preventDefault(); container.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const activeElement = document.activeElement;
      const outside = !container.contains(activeElement);
      if (event.shiftKey && (activeElement === first || outside)) { event.preventDefault(); last.focus(); return; }
      if (!event.shiftKey && (activeElement === last || outside)) { event.preventDefault(); first.focus(); }
    };
    container.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      container.removeEventListener('keydown', onKeyDown);
      for (const element of background) {
        element.removeAttribute('inert');
        element.removeAttribute('aria-hidden');
      }
      // inert 解除后再把焦点还给触发元素,否则浏览器会拒绝聚焦。
      if (previous && previous.isConnected && typeof previous.focus === 'function' && document.activeElement !== previous) {
        previous.focus();
      }
    };
  }, [active, containerRef]);
}
