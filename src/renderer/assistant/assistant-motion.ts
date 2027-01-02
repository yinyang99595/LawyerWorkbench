/**
 * AI 小助理抽屉开合动效的时间解析工具。
 * 独立于组件文件导出，避免 react-refresh 对组件模块只导出组件的限制。
 */

/** 退场结束后额外多留一帧（60Hz ≈ 16.7ms），避免最后一帧被提前卸载。 */
export const CLOSE_FRAME_MARGIN_MS = Math.ceil(1000 / 60);
/** 仅当运行环境完全没有计算样式（非浏览器/非 jsdom）时使用的兜底值。 */
export const FALLBACK_CLOSE_MS = 200;

/**
 * 把 CSS 时间值解析为毫秒：支持 `s` 与 `ms` 两种单位（浏览器计算样式可能返回 ".18s" 或 "180ms"）。
 * 非时间值、非正数或未知单位返回 null，由调用方明确处理。
 */
export function parseCssTimeMs(raw: string): number | null {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(ms|s)$/i.exec(raw.trim());
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  return match[2].toLowerCase() === 's' ? value * 1000 : value;
}

/** 退场节点保留时长：解析 --dur-assistant-close 令牌并另加一帧余量（不猜测、不吞掉真实浏览器单位）。 */
export function assistantCloseDelay(styleSource?: Pick<CSSStyleDeclaration, 'getPropertyValue'>): number {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return FALLBACK_CLOSE_MS;
  try {
    const computed = styleSource ?? window.getComputedStyle(document.documentElement);
    const parsed = parseCssTimeMs(computed.getPropertyValue('--dur-assistant-close'));
    if (parsed !== null) return parsed + CLOSE_FRAME_MARGIN_MS;
  } catch { /* 计算样式不可用时才退回兜底值。 */ }
  return FALLBACK_CLOSE_MS;
}
