import type { AssistantSource, CitationValidationResult } from '../../shared/assistant';

const VALID_MARKER = /\[S(\d+)\]/g;
const EXEMPT_HEADING = /^(已知事实|关键时间|待核实事项|待核实|法律依据|案件材料来源|来源|小结|总结|结论|建议|风险提示|注意事项)[：:]?$/;
const FACTUAL_HINT = /(\d{4}\s*年|\d{1,2}\s*月|\d{1,2}\s*日|\d+\s*(元|万元|万元整|万)|交付|签收|签订|签署|约定|支付|转账|收到|提交|立案|开庭|判决|裁定|合同|协议|材料|证据|文号|案号|法院|仲裁|金额|期限|到期|截止|地址|当事人|原告|被告|第三人|申请人|被申请人|主张|记载|显示|确认|履行|违约|验收|收据|原件)/;
const LIST_ITEM = /^([-*•]|\d+[.、)]|[（(]\d+[）)])\s*/;

/**
 * 校验模型回答中的本地来源编号。
 * 规则：
 * 1. 只有本次确实发送过的来源编号（1..N）有效；
 * 2. 无效编号改为“待核实”，不保留为可点击引用；
 * 3. 明显包含日期、金额、案件事实或列表项但没有任何来源编号的句子追加“待核实”。
 */
export class CitationValidator {
  public validate(answer: string, sources: AssistantSource[]): CitationValidationResult {
    const validNumbers = new Set<number>();
    for (const source of sources) {
      if (Number.isInteger(source.number) && source.number > 0) validNumbers.add(source.number);
    }
    const cited = new Set<number>();
    const invalid = new Set<number>();
    const replaced = answer.replace(VALID_MARKER, (full, digits: string) => {
      const number = Number(digits);
      if (validNumbers.has(number)) {
        cited.add(number);
        return full;
      }
      invalid.add(number);
      return `（待核实：来源 S${number} 不存在）`;
    });

    let unverifiedCount = 0;
    let inUnverifiedSection = false;
    const lines = replaced.split('\n').map((line) => {
      const trimmed = line.trim();
      const bare = trimmed.replace(/^#+\s*/, '').replace(/^[-*•]\s*/, '');
      if (/^(待核实事项|待核实)[：:]?$/.test(bare)) {
        inUnverifiedSection = true;
        return line;
      }
      if (/^(已知事实|关键时间|法律依据|案件材料来源|来源|小结|总结|结论|建议|风险提示)[：:]?$/.test(bare)) {
        inUnverifiedSection = false;
        return line;
      }
      if (inUnverifiedSection) return line;
      if (!trimmed || /\[S\d+\]/.test(line) || /待核实/.test(line)) return line;
      if (isExemptLine(trimmed)) return line;
      if (!looksFactual(trimmed)) return line;
      unverifiedCount += 1;
      return `${line}（待核实：未标注来源）`;
    });

    return {
      sanitizedText: lines.join('\n'),
      citedNumbers: [...cited].sort((a, b) => a - b),
      invalidNumbers: [...invalid].sort((a, b) => a - b),
      unverifiedCount
    };
  }
}

function isExemptLine(trimmed: string): boolean {
  if (trimmed.startsWith('#') || trimmed.startsWith('>')) return true;
  if (/^[-*_]{3,}$/.test(trimmed)) return true;
  if (EXEMPT_HEADING.test(trimmed)) return true;
  if (trimmed.length < 10) return true;
  if (/^(AI 生成内容|本地(查询|检索)结果|以上|如需|提示[：:])/.test(trimmed)) return true;
  if (/(当前信息不足|无法确认|无法核实|未找到|未检索到|没有找到)/.test(trimmed)) return true;
  if (/[：:]$/.test(trimmed)) return true;
  return false;
}

function looksFactual(trimmed: string): boolean {
  if (FACTUAL_HINT.test(trimmed)) return true;
  if (LIST_ITEM.test(trimmed) && trimmed.length >= 12) return true;
  return false;
}