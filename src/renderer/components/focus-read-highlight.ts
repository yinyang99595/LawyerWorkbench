/**
 * 在原文中定位来源片段。优先整段匹配，其次逐行/逐句匹配，最后用滑动窗口命中
 * 切片首尾（重叠区可能从句子中间开始），返回原文中的字符范围。
 */
export function findHighlightExcerptRange(content: string, excerpt: string): { start: number; end: number } | null {
  if (!content || !excerpt) return null;
  const normalized = excerpt.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return null;
  const direct = content.indexOf(normalized);
  if (direct >= 0) return { start: direct, end: direct + normalized.length };
  const candidates: string[] = [];
  for (const line of normalized.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length >= 4) candidates.push(trimmed);
  }
  for (const line of normalized.split('\n')) {
    for (const sentence of line.split(/[。；;！？!?]/)) {
      const trimmed = sentence.trim();
      if (trimmed.length >= 6) candidates.push(trimmed);
    }
  }
  candidates.sort((left, right) => right.length - left.length);
  for (const candidate of candidates) {
    const index = content.indexOf(candidate);
    if (index >= 0) return { start: index, end: index + candidate.length };
  }
  const compact = normalized.replace(/^.*?(?:：|:)\s*/s, '');
  const windowSize = Math.min(24, compact.length);
  if (windowSize >= 8) {
    for (let offset = 0; offset + windowSize <= compact.length; offset += 8) {
      const piece = compact.slice(offset, offset + windowSize).trim();
      if (piece.length < 8) continue;
      const index = content.indexOf(piece);
      if (index >= 0) return { start: index, end: index + piece.length };
    }
  }
  return null;
}