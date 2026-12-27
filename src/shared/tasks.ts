import { z } from 'zod';
import { taskDraftKeySchema } from './task-drafts';

export const TASK_STATUSES = ['待处理', '进行中', '已完成', '已取消', '已归档'] as const;
export const TASK_PRIORITIES = ['低', '普通', '高', '紧急'] as const;
export const CALENDAR_EVENT_TYPES = ['日程', '会议', '庭审', '截止日期', '其他'] as const;

const nullableUuid = z.preprocess((value) => value ?? '', z.string().trim().transform((value) => value || null).refine((value) => value === null || z.string().uuid().safeParse(value).success, '关联案件无效。'));
const nullableText = (limit: number, label: string) => z.preprocess((value) => value ?? '', z.string().trim().max(limit, `${label}不能超过 ${limit} 个字符。`).transform((value) => value || null));
const nullableDate = z.preprocess((value) => value ?? '', z.string().trim().transform((value) => value || null).refine((value) => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value), '日期格式应为 YYYY-MM-DD。'));
const dateTime = z.string().datetime({ offset: true }).refine((value) => Number.isFinite(Date.parse(value)), '时间或时区无效。');

export const TASK_SOURCE_TYPES = ['document', 'evidence'] as const;
export type TaskSourceType = typeof TASK_SOURCE_TYPES[number];
const nullableSourceType = z.preprocess((value) => value ?? '', z.string().trim().transform((value) => value || null).refine((value) => value === null || (TASK_SOURCE_TYPES as readonly string[]).includes(value), '来源类型无效。'));
const nullableSourceId = z.preprocess((value) => value ?? '', z.string().trim().transform((value) => value || null).refine((value) => value === null || z.string().uuid().safeParse(value).success, '来源材料无效。'));

const taskFields = { title: z.string().trim().min(1, '请填写任务标题。').max(200, '任务标题不能超过 200 个字符。'), caseId: nullableUuid, status: z.enum(TASK_STATUSES), priority: z.enum(TASK_PRIORITIES), dueDate: nullableDate, description: nullableText(10000, '任务描述'), notes: nullableText(10000, '备注'), sourceType: nullableSourceType, sourceId: nullableSourceId };
const validateSourcePair = (value: { sourceType: string | null; sourceId: string | null }) => (value.sourceType === null) === (value.sourceId === null);
const sourcePairMessage = { message: '来源类型和来源材料必须同时提供。', path: ['sourceType'] };
export const taskInputSchema = z.object(taskFields).refine(validateSourcePair, sourcePairMessage);
export const taskCreateSchema = taskInputSchema;
export const taskUpdateSchema = z.object({ ...taskFields, id: z.string().uuid() }).refine(validateSourcePair, sourcePairMessage);
export const taskCreateFromDraftSchema = z.object({ ...taskFields, draftKey: taskDraftKeySchema, draftId: z.string().uuid() }).refine(validateSourcePair, sourcePairMessage);
export const taskIdSchema = z.object({ id: z.string().uuid() });
export const taskListSchema = z.object({ query: z.string().trim().max(200).optional().default(''), caseId: z.string().uuid().optional(), status: z.enum(TASK_STATUSES).optional(), scope: z.enum(['active', 'archived', 'deleted', 'all']).optional().default('active'), sortBy: z.enum(['dueDate', 'updatedAt', 'createdAt', 'priority', 'status']).optional().default('dueDate'), sortDirection: z.enum(['asc', 'desc']).optional().default('asc'), limit: z.number().int().min(1).max(100).optional().default(50), offset: z.number().int().min(0).optional().default(0) });
export const taskStatusSchema = z.object({ id: z.string().uuid(), status: z.enum(TASK_STATUSES) });
const calendarEventObjectSchema = z.object({ caseId: nullableUuid, title: z.string().trim().min(1, '请填写日程标题。').max(200, '日程标题不能超过 200 个字符。'), eventType: z.enum(CALENDAR_EVENT_TYPES), startAt: dateTime, endAt: dateTime.nullable(), notes: nullableText(10000, '备注') });
export const calendarEventInputSchema = calendarEventObjectSchema.refine((value) => !value.endAt || Date.parse(value.endAt) >= Date.parse(value.startAt), '结束时间不能早于开始时间。');
export const calendarEventCreateSchema = calendarEventInputSchema;
export const calendarEventUpdateSchema = calendarEventObjectSchema.extend({ id: z.string().uuid() }).refine((value) => !value.endAt || Date.parse(value.endAt) >= Date.parse(value.startAt), '结束时间不能早于开始时间。');
export const calendarEventIdSchema = z.object({ id: z.string().uuid() });
export const calendarListSchema = z.object({ from: dateTime, to: dateTime }).refine((value) => Date.parse(value.to) >= Date.parse(value.from), '查询结束时间不能早于开始时间。');

export type TaskInput = z.output<typeof taskInputSchema>;
export type TaskCreateInput = z.output<typeof taskCreateSchema>;
export type TaskCreateFromDraftInput = z.output<typeof taskCreateFromDraftSchema>;
export type TaskUpdateInput = z.output<typeof taskUpdateSchema>;
export type TaskListRequest = z.output<typeof taskListSchema>;
export type CalendarEventInput = z.output<typeof calendarEventInputSchema>;
export type CalendarEventCreateInput = z.output<typeof calendarEventCreateSchema>;
export type CalendarEventUpdateInput = z.output<typeof calendarEventUpdateSchema>;
export interface TaskRecord extends TaskInput { id: string; draftId?: string | null; archivedAt: string | null; completedAt: string | null; createdAt: string; updatedAt: string; deletedAt: string | null; caseName: string | null; }
export interface TaskListResult { items: TaskRecord[]; total: number; }
export interface CalendarEventRecord extends CalendarEventInput { id: string; createdAt: string; updatedAt: string; deletedAt: string | null; caseName: string | null; source: 'calendar' | 'task' | 'hearing'; sourceId: string; }
