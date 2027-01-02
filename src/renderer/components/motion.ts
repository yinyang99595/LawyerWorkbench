/**
 * 统一的减少动效判断（第 1 批微交互 / E 动效基础体检）。
 * 同时尊重系统偏好 `prefers-reduced-motion: reduce` 与应用内 `html.reduced-motion` 类，
 * 供 JS 平滑滚动等无法由 CSS 控制的定位行为使用。
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return true;
    }
  } catch { /* matchMedia 不可用时回退到 html.reduced-motion 类。 */ }
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('reduced-motion');
  }
  return false;
}

/** 需要平滑滚动时返回 'smooth'，减少动效下必须瞬时跳转返回 'auto'。 */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}
