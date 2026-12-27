import { describe, expect, it } from 'vitest';
import { hearingLabel, isTaskOverdue } from './date-labels';

describe('hearingLabel', () => {
  it('shows a past hearing as 原定开庭 instead of an overdue warning', () => {
    expect(hearingLabel('2026-12-18', '2026-12-27')).toMatchObject({ text: '原定开庭 12月18日', tone: 'past' });
  });

  it('shows relative time and the concrete date for today and tomorrow', () => {
    expect(hearingLabel('2026-12-27', '2026-12-27')).toMatchObject({ text: '今天开庭 · 12月27日', tone: 'today' });
    expect(hearingLabel('2026-12-28', '2026-12-27')).toMatchObject({ text: '明天开庭 · 12月28日', tone: 'soon' });
  });

  it('keeps plain dates for later hearings and includes the year across years', () => {
    expect(hearingLabel('2027-02-08', '2026-12-27')).toMatchObject({ text: '2027年2月8日', tone: 'none' });
    expect(hearingLabel('2027-01-08', '2026-12-27')).toMatchObject({ text: '2027年1月8日', tone: 'soon' });
    expect(hearingLabel('2026-12-31', '2026-12-27')).toMatchObject({ text: '12月31日', tone: 'soon' });
  });
});

describe('isTaskOverdue', () => {
  it('only marks unfinished tasks whose deadline has passed', () => {
    expect(isTaskOverdue('2026-12-20', '2026-12-27', '待处理')).toBe(true);
    expect(isTaskOverdue('2026-12-20', '2026-12-27', '已完成')).toBe(false);
    expect(isTaskOverdue('2026-12-27', '2026-12-27', '待处理')).toBe(false);
    expect(isTaskOverdue(null, '2026-12-27', '待处理')).toBe(false);
  });
});