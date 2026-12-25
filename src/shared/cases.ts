import { z } from 'zod';

export const CASE_STATUSES = ['咨询', '委托', '立案', '审理中', '已判决', '执行中', '已结案', '已归档'] as const;
export const CASE_TYPES = ['民事', '刑事', '行政', '执行', '非诉', '合同', '婚姻家庭', '劳动', '交通', '公司', '其他'] as const;
export const CASE_SORT_FIELDS = ['updatedAt', 'createdAt', 'hearingDate'] as const;

export type CaseStatus = typeof CASE_STATUSES[number];
export type CaseType = typeof CASE_TYPES[number] | (string & {});
export type CaseSortField = typeof CASE_SORT_FIELDS[number];

const nullableText = (maxLength: number, label = '内容') => z.preprocess((value) => value ?? '', z.string().trim().max(maxLength, `${label}不能超过 ${maxLength} 个字符。`).transform((value) => value || null));
const nullableDate = z.preprocess((value) => value ?? '', z.string().trim().transform((value) => value || null).refine(
  (value) => value === null || isCalendarDate(value),
  '日期格式应为 YYYY-MM-DD。'
));
const nullableUuid = z.preprocess((value) => value ?? '', z.string().trim().transform((value) => value || null).refine((value) => value === null || z.string().uuid().safeParse(value).success, '关联客户无效。'));

export const caseInputSchema = z.object({
  caseName: z.string().trim().min(1, '请填写案件名称。').max(200, '案件名称不能超过 200 个字符。'),
  caseNumber: nullableText(100, '案件编号'),
  caseType: z.string().trim().min(1, '请选择或填写案件类型。').max(40, '案件类型不能超过 40 个字符。'),
  status: z.enum(CASE_STATUSES),
  court: nullableText(200, '法院'),
  judge: nullableText(100, '承办法官'),
  filingDate: nullableDate,
  hearingDate: nullableDate,
  amount: z.preprocess((value) => value ?? '', z.string().trim().transform((value) => value || null).refine(
    (value) => value === null || /^\d+(\.\d{1,2})?$/.test(value),
    '涉案金额应为最多两位小数的非负数字。'
  )),
  description: nullableText(10000, '案件描述'),
  notes: nullableText(10000, '备注'),
  primaryClientId: nullableUuid
});

export const caseCreateSchema = caseInputSchema;
export const caseUpdateSchema = caseInputSchema.extend({ id: z.string().uuid() });
export const caseIdSchema = z.object({ id: z.string().uuid() });
export const caseStatusSchema = z.object({ id: z.string().uuid(), status: z.enum(CASE_STATUSES) });
export const caseListSchema = z.object({
  query: z.string().trim().max(200).optional().default(''),
  status: z.enum(CASE_STATUSES).optional(),
  caseType: z.string().trim().max(40).optional(),
  scope: z.enum(['active', 'archived', 'deleted', 'all']).optional().default('active'),
  sortBy: z.enum(CASE_SORT_FIELDS).optional().default('updatedAt'),
  sortDirection: z.enum(['asc', 'desc']).optional().default('desc'),
  limit: z.number().int().min(1).max(100).optional().default(50),
  offset: z.number().int().min(0).optional().default(0)
});

export type CaseInput = z.output<typeof caseInputSchema>;
export type CaseCreateInput = z.output<typeof caseCreateSchema>;
export type CaseUpdateInput = z.output<typeof caseUpdateSchema>;
export type CaseListRequest = z.output<typeof caseListSchema>;

export interface CaseRecord extends CaseInput {
  id: string;
  /** 主要委托人名称;仅用于列表展示,写入时忽略。 */
  primaryClientName?: string | null;
  archivedAt: string | null;
  archivedFromStatus: CaseStatus | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CaseListResult {
  items: CaseRecord[];
  total: number;
}

/** 范围与状态计数,供案件列表的筛选药丸展示真实数量。 */
export interface CaseCounts {
  scope: Record<'active' | 'archived' | 'deleted', number>;
  status: Record<string, number>;
}

export interface CaseDashboard {
  today: string;
  deadlines: Array<{ id: string; title: string; dueDate: string; caseId: string | null; caseName: string | null }>;
  appointments: Array<{ id: string; title: string; startAt: string; caseId: string | null; caseName: string | null }>;
  currentCaseCount: number;
  inProgressCaseCount: number;
  upcomingHearings: CaseRecord[];
  recentCases: CaseRecord[];
}

export interface CaseClientRecord { id: string; name: string; clientType: string; phone: string | null; email: string | null; isPrimary: boolean; deletedAt: string | null; }

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
