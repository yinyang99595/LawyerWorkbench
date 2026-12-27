/** 开庭日期文案：过去的开庭显示为「原定开庭」，今天/明天同时给出相对时间与具体日期。 */

export type HearingTone = 'none' | 'soon' | 'today' | 'past';

export interface HearingLabel {
  text: string;
  tone: HearingTone;
  title: string;
}

function dayNumber(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Math.round(Date.UTC(year, month - 1, day) / 86400000);
}

export function hearingLabel(hearingDate: string | null, today: string): HearingLabel | null {
  if (!hearingDate || !/^\d{4}-\d{2}-\d{2}$/.test(hearingDate) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const [year, month, day] = hearingDate.split('-').map(Number);
  const todayYear = Number(today.slice(0, 4));
  const monthDay = `${month}月${day}日`;
  const display = year === todayYear ? monthDay : `${year}年${monthDay}`;
  const diff = dayNumber(hearingDate) - dayNumber(today);
  if (diff < 0) return { text: `原定开庭 ${display}`, tone: 'past', title: `原定开庭日期 ${hearingDate}（已过）` };
  if (diff === 0) return { text: `今天开庭 · ${display}`, tone: 'today', title: `开庭日期 ${hearingDate}（今天）` };
  if (diff === 1) return { text: `明天开庭 · ${display}`, tone: 'soon', title: `开庭日期 ${hearingDate}（明天）` };
  return { text: display, tone: diff <= 14 ? 'soon' : 'none', title: `开庭日期 ${hearingDate}` };
}

/** 任务是否逾期：只对已过截止日期且尚未完成的任务成立。 */
export function isTaskOverdue(dueDate: string | null, today: string, status: string): boolean {
  if (!dueDate) return false;
  if (status === '已完成' || status === '已取消' || status === '已归档') return false;
  return dueDate < today;
}