import { z } from 'zod';

const nullableUuid = z.preprocess(
  (value) => value ?? '',
  z.string().trim().transform((value) => value || null).refine((value) => value === null || z.string().uuid().safeParse(value).success, '关联案件无效。')
);
const nullableDate = z.preprocess(
  (value) => value ?? '',
  z.string().trim().transform((value) => value || null).refine((value) => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value), '日期格式应为 YYYY-MM-DD。')
);

export const taskDraftKeySchema = z.string().trim().min(1, '草稿标识不能为空。').max(200, '草稿标识过长。');

export const taskDraftGetSchema = z.object({ key: taskDraftKeySchema });

export const taskDraftRemoveSchema = z.object({
  key: taskDraftKeySchema,
  id: z.string().uuid().nullable().optional()
});

/** 草稿正文保持用户原始输入，不在保存时裁剪空白。 */
export const taskDraftSaveSchema = z.object({
  key: taskDraftKeySchema,
  id: z.string().uuid().nullable().optional(),
  title: z.string().max(500, '草稿内容不能超过 500 个字符。').refine((value) => value.trim().length > 0, '草稿内容不能为空。'),
  caseId: nullableUuid,
  dueDate: nullableDate
});

export const taskDraftRecordSchema = z.object({
  key: z.string(),
  id: z.string().uuid(),
  title: z.string(),
  caseId: z.string().uuid().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  updatedAt: z.string().datetime()
});

export type TaskDraftGetInput = z.output<typeof taskDraftGetSchema>;
export type TaskDraftRemoveInput = z.output<typeof taskDraftRemoveSchema>;
export type TaskDraftSaveInput = z.output<typeof taskDraftSaveSchema>;
export type TaskDraftRecord = z.output<typeof taskDraftRecordSchema>;