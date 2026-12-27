import { describe, expect, it } from 'vitest';
import type { AssistantSource } from '../../shared/assistant';
import { CitationValidator } from './citation-validator';

function source(number: number): AssistantSource {
  return {
    number,
    key: `document:doc-${number}:0`,
    sourceType: 'document',
    sourceId: `doc-${number}`,
    chunkIndex: 0,
    title: `材料${number}`,
    caseId: 'case-1',
    caseName: '测试案件',
    locator: '正文',
    excerpt: '正文片段'
  };
}

describe('CitationValidator', () => {
  it('只接受本次发送过的编号，并把无效编号降级为待核实', () => {
    const validator = new CitationValidator();
    const result = validator.validate('已知事实：\n材料甲记载 2026 年 5 月 8 日交付 [S1]。\n另一份材料记载该事实 [S99]。', [source(1)]);
    expect(result.citedNumbers).toEqual([1]);
    expect(result.invalidNumbers).toEqual([99]);
    expect(result.sanitizedText).toContain('[S1]');
    expect(result.sanitizedText).toContain('（待核实：来源 S99 不存在）');
    expect(result.sanitizedText).not.toContain('[S99]');
    expect(result.unverifiedCount).toBe(0);
  });

  it('对带日期或案件事实但没有任何来源编号的句子追加待核实，纯标题和无事实建议不误标', () => {
    const validator = new CitationValidator();
    const result = validator.validate([
      '已知事实',
      '材料乙记载买方于 2026 年 5 月 10 日签收。',
      '待核实事项：',
      '付款凭证是否已经提交，材料未交代。',
      '如需进一步核对，请查看合同原件。'
    ].join('\n'), [source(1), source(2)]);
    expect(result.unverifiedCount).toBe(1);
    expect(result.sanitizedText).toContain('材料乙记载买方于 2026 年 5 月 10 日签收。（待核实：未标注来源）');
    expect(result.sanitizedText).not.toContain('已知事实（待核实');
    expect(result.sanitizedText).not.toContain('付款凭证是否已经提交，材料未交代。（待核实');
  });

  it('没有来源时把所有引用编号都判为无效', () => {
    const validator = new CitationValidator();
    const result = validator.validate('交付日期为 5 月 8 日 [S1]，另见 [S2]。', []);
    expect(result.citedNumbers).toEqual([]);
    expect(result.invalidNumbers).toEqual([1, 2]);
    expect(result.sanitizedText).toContain('（待核实：来源 S1 不存在）');
    expect(result.sanitizedText).toContain('（待核实：来源 S2 不存在）');
  });
});