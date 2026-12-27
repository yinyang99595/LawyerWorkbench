import { describe, expect, it } from 'vitest';
import { suggestDueDate } from './date-suggestion';

// 2026-12-27 是周日。
const sunday = new Date(2026, 11, 27, 10, 30);

describe('suggestDueDate', () => {
  it('suggests the coming Friday for “周五前核对回单”', () => {
    const result = suggestDueDate('周五前核对回单', sunday);
    expect(result).toMatchObject({ date: '2027-01-01', label: '周五（2027年1月1日）', kind: 'weekday' });
  });

  it('suggests tomorrow for a client call note without forcing it', () => {
    const result = suggestDueDate('明天下午客户送收据', sunday);
    expect(result).toMatchObject({ date: '2026-12-28', label: '明天（12月28日）', kind: 'tomorrow' });
  });

  it('resolves next-week weekdays from the next Monday', () => {
    expect(suggestDueDate('下周一前整理证据目录', sunday)).toMatchObject({ date: '2026-12-28', label: '周一（12月28日）', kind: 'next-week' });
    expect(suggestDueDate('下周五前提交代理词', new Date(2026, 11, 28, 9))).toMatchObject({ date: '2027-01-08', label: '周五（2027年1月8日）', kind: 'next-week' });
  });

  it('understands explicit ISO dates, month-day dates and month end', () => {
    expect(suggestDueDate('2026-12-31 前完成质证意见', sunday)).toMatchObject({ date: '2026-12-31', label: '12月31日', kind: 'explicit' });
    expect(suggestDueDate('1月5日前交证据原件', sunday)).toMatchObject({ date: '2027-01-05', label: '2027年1月5日', kind: 'explicit' });
    expect(suggestDueDate('月底前结清诉讼费', sunday)).toMatchObject({ date: '2026-12-31', label: '月底（12月31日）', kind: 'month-end' });
  });

  it('returns null when the text has no recognizable date', () => {
    expect(suggestDueDate('核对转账回单', sunday)).toBeNull();
    expect(suggestDueDate('   ', sunday)).toBeNull();
  });
});