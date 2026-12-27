import {
  SEARCH_CHUNK_MAX_CHARS,
  SEARCH_CHUNK_MIN_CHARS,
  SEARCH_CHUNK_OVERLAP_CHARS
} from '../../shared/search';

export interface ChunkOptions {
  maxChars?: number;
  minChars?: number;
  overlapChars?: number;
}

export interface TextChunk {
  index: number;
  text: string;
  charStart: number;
  charEnd: number;
  locator: string;
}

interface Span {
  start: number;
  end: number;
  text: string;
}

/**
 * 按段落/句末边界切成约 500–800 字的片段，相邻片段保留 80 字重叠。
 * 短文本保留为单一片段，不为了凑长度制造空话。
 */
export function splitTextIntoChunks(input: string, options: ChunkOptions = {}): TextChunk[] {
  const normalized = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const maxChars = options.maxChars ?? SEARCH_CHUNK_MAX_CHARS;
  const minChars = options.minChars ?? SEARCH_CHUNK_MIN_CHARS;
  const overlapChars = options.overlapChars ?? SEARCH_CHUNK_OVERLAP_CHARS;
  if (!Number.isInteger(maxChars) || maxChars < 2) throw new Error('切片最大长度必须是大于 1 的整数。');
  if (!Number.isInteger(minChars) || minChars < 1 || minChars > maxChars) throw new Error('切片最小长度必须介于 1 与最大长度之间。');
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars >= minChars) throw new Error('切片重叠长度必须小于最小长度。');

  if (normalized.length <= maxChars) {
    return [{ index: 0, text: normalized, charStart: 0, charEnd: normalized.length, locator: '第 1 段' }];
  }

  const spans: Span[] = [];
  let start = 0;
  let index = 0;

  while (start < normalized.length) {
    if (normalized.length - start <= maxChars) {
      const finalSpan = trimSpan(normalized, start, normalized.length);
      if (finalSpan) spans.push(finalSpan);
      break;
    }

    const lowerBound = Math.min(start + minChars, normalized.length);
    const upperBound = Math.min(start + maxChars, normalized.length);
    const boundary = findBoundaryEnd(normalized.slice(lowerBound, upperBound));
    const rawEnd = boundary > 0 ? lowerBound + boundary : upperBound;
    const span = trimSpan(normalized, start, adjustSurrogateBoundary(normalized, rawEnd));
    if (!span) {
      start = Math.min(rawEnd + 1, normalized.length);
      continue;
    }

    spans.push(span);
    if (span.end >= normalized.length) break;
    const nextStart = Math.max(start + 1, span.end - overlapChars);
    start = nextStart;
  }

  return spans.map((span) => ({
    index: index++,
    text: span.text,
    charStart: span.start,
    charEnd: span.end,
    locator: `第 ${paragraphNumberAt(normalized, span.start)} 段`
  }));
}

function findBoundaryEnd(slice: string): number {
  const pattern = /\n\n|\n|[。；！？]/g;
  let last = 0;
  for (const match of slice.matchAll(pattern)) {
    const end = (match.index ?? 0) + match[0].length;
    if (end > last) last = end;
  }
  return last;
}

function adjustSurrogateBoundary(text: string, end: number): number {
  if (end <= 0 || end >= text.length) return end;
  const code = text.charCodeAt(end - 1);
  return code >= 0xd800 && code <= 0xdbff ? end - 1 : end;
}

function trimSpan(text: string, start: number, end: number): Span | null {
  const raw = text.slice(start, end);
  const content = raw.trim();
  if (!content) return null;
  const leading = raw.length - raw.trimStart().length;
  const trailing = raw.length - raw.trimEnd().length;
  return { start: start + leading, end: end - trailing, text: content };
}

function paragraphNumberAt(text: string, offset: number): number {
  const prefix = text.slice(0, offset);
  let number = 1;
  for (const match of prefix.matchAll(/\n[\t ]*\n/g)) {
    if (match.index !== undefined) number += 1;
  }
  return number;
}