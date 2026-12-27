import { describe, expect, it } from 'vitest';
import { splitTextIntoChunks } from './text-chunker';

describe('splitTextIntoChunks', () => {
  it('keeps short text as a single chunk and ignores empty input', () => {
    expect(splitTextIntoChunks('  \n ')).toEqual([]);
    const chunks = splitTextIntoChunks('这是一段简短的备注。');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ index: 0, text: '这是一段简短的备注。', charStart: 0, charEnd: 10, locator: '第 1 段' });
  });

  it('splits long Chinese text into 500–800 character chunks with 80 character overlap', () => {
    const paragraphs = Array.from({ length: 12 }, (_, index) => {
      const base = `第${index + 1}段说明：合同履行过程中双方就交付与签收日期产生争议，需要结合转账回单以及往来函件逐项核对事实。`;
      return `${base}${base}${base}${base}`;
    });
    const input = paragraphs.join('\n\n');
    const chunks = splitTextIntoChunks(input);

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(800);
      expect(chunk.locator).toMatch(/^第 \d+ 段$/);
      expect(chunk.text.length).toBeGreaterThan(0);
    }
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.text.length).toBeGreaterThanOrEqual(500);
    }
    for (let index = 1; index < chunks.length; index += 1) {
      const previous = chunks[index - 1]!;
      const current = chunks[index]!;
      expect(current.charStart).toBe(previous.charEnd - 80);
      expect(current.text.slice(0, 80)).toBe(previous.text.slice(-80));
    }
  });

  it('handles one oversized paragraph by punctuation boundaries without exceeding the limit', () => {
    const sentence = '这是一句用于测试超长段落切片边界的中文句子，包含准确的日期和金额。';
    const input = sentence.repeat(90);
    const chunks = splitTextIntoChunks(input);

    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.text.length <= 800)).toBe(true);
    expect(chunks.slice(0, -1).every((chunk) => chunk.text.length >= 500)).toBe(true);
    expect(chunks.map((chunk) => chunk.text).join('')).toContain('准确的日期和金额');
  });

  it('rejects invalid chunk options', () => {
    expect(() => splitTextIntoChunks('文本', { minChars: 900, maxChars: 800 })).toThrow('最小长度');
    expect(() => splitTextIntoChunks('文本', { overlapChars: 500, minChars: 500, maxChars: 800 })).toThrow('重叠长度');
  });
});