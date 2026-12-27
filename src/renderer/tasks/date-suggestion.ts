/**
 * 提交前的截止日期识别：只生成可选的建议，不替用户决定期限。
 * 识别对象是输入文本里明确出现的时间说法（ISO 日期、M月D日、今天/明天/后天、周X、下周X、月底、N天后）。
 */

export type DueSuggestionKind = 'today' | 'tomorrow' | 'after-tomorrow' | 'weekday' | 'next-week' | 'month-end' | 'relative-days' | 'explicit';

export interface DueSuggestion {
  /** 建议的截止日期 YYYY-MM-DD（本地日历日） */
  date: string;
  /** 面向用户的展示文案，例如「周五（1月1日）」「明天（12月28日）」 */
  label: string;
  /** 命中的原文片段 */
  matchedText: string;
  kind: DueSuggestionKind;
}

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEKDAY_CHARS: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0 };

const pad = (value: number): string => String(value).padStart(2, '0');

export function toLocalDateString(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseLocalDate(value: string): Date | null {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatMonthDay(date: Date, now: Date): string {
  const prefix = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}年`;
  return `${prefix}${date.getMonth() + 1}月${date.getDate()}日`;
}

function weekdayLabel(date: Date, now: Date): string {
  return `${WEEKDAY_NAMES[date.getDay()]}（${formatMonthDay(date, now)}）`;
}

interface Candidate extends DueSuggestion {
  index: number;
}

export function suggestDueDate(text: string, now: Date): DueSuggestion | null {
  const source = text.trim();
  if (!source) return null;
  const today = startOfDay(now);
  const candidates: Candidate[] = [];
  const push = (candidate: Omit<Candidate, 'date'> & { date: Date }): void => {
    candidates.push({ ...candidate, date: toLocalDateString(candidate.date) });
  };

  const iso = /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/.exec(source);
  if (iso) {
    const date = parseLocalDate(`${iso[1]}-${pad(Number(iso[2]))}-${pad(Number(iso[3]))}`);
    if (date) push({ index: iso.index, matchedText: iso[0], kind: 'explicit', label: formatMonthDay(date, now), date });
  }

  const monthDay = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/.exec(source);
  if (monthDay) {
    const month = Number(monthDay[1]);
    const day = Number(monthDay[2]);
    let date = parseLocalDate(`${now.getFullYear()}-${pad(month)}-${pad(day)}`);
    if (date && date.getTime() < today.getTime()) date = parseLocalDate(`${now.getFullYear() + 1}-${pad(month)}-${pad(day)}`);
    if (date) push({ index: monthDay.index, matchedText: monthDay[0], kind: 'explicit', label: formatMonthDay(date, now), date });
  }

  const relative = /(大后天|后天|明天|明日|今天|今日)/.exec(source);
  if (relative) {
    const offsets: Record<string, number> = { 今天: 0, 今日: 0, 明天: 1, 明日: 1, 后天: 2, 大后天: 3 };
    const offset = offsets[relative[1]] ?? 0;
    const date = addDays(today, offset);
    const label = offset === 0 ? `今天（${formatMonthDay(date, now)}）` : offset === 1 ? `明天（${formatMonthDay(date, now)}）` : offset === 2 ? `后天（${formatMonthDay(date, now)}）` : formatMonthDay(date, now);
    push({ index: relative.index, matchedText: relative[0], kind: offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : 'after-tomorrow', label, date });
  }

  const weekday = /(下下周|下周|下星期|下礼拜|本周|这周|周|星期|礼拜)([一二三四五六日天1-7])/.exec(source);
  if (weekday) {
    const targetDow = WEEKDAY_CHARS[weekday[2]];
    let date: Date;
    let kind: DueSuggestionKind;
    if (weekday[1].startsWith('下')) {
      const todayDow = now.getDay() === 0 ? 7 : now.getDay();
      const toNextMonday = 8 - todayDow;
      const offsetInWeek = targetDow === 0 ? 6 : targetDow - 1;
      date = addDays(today, toNextMonday + offsetInWeek + (weekday[1] === '下下周' ? 7 : 0));
      kind = weekday[1] === '下下周' ? 'weekday' : 'next-week';
    } else {
      const delta = (targetDow - now.getDay() + 7) % 7;
      date = addDays(today, delta);
      kind = 'weekday';
    }
    push({ index: weekday.index, matchedText: weekday[0], kind, label: weekdayLabel(date, now), date });
  }

  const monthEnd = /(本月底|这个月底|月底|月末)/.exec(source);
  if (monthEnd) {
    const date = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    push({ index: monthEnd.index, matchedText: monthEnd[0], kind: 'month-end', label: `月底（${formatMonthDay(date, now)}）`, date });
  }

  const relativeDays = /(\d{1,2})\s*天(?:后|内)/.exec(source);
  if (relativeDays) {
    const days = Number(relativeDays[1]);
    if (days >= 1 && days <= 365) {
      const date = addDays(today, days);
      push({ index: relativeDays.index, matchedText: relativeDays[0], kind: 'relative-days', label: formatMonthDay(date, now), date });
    }
  }

  if (!candidates.length) return null;
  candidates.sort((left, right) => left.index - right.index);
  const best = candidates[0];
  return { date: best.date, label: best.label, matchedText: best.matchedText, kind: best.kind };
}