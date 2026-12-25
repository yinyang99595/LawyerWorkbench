import { z } from 'zod';

export const DOCUMENT_TYPES = ['起诉状', '答辩状', '上诉状', '申请书', '代理词', '法律意见书', '合同', '判决书', '裁定书', '调解书', '传票', '庭审笔录', '证据材料', '律师函', '委托合同', '其他'] as const;
export const DOCUMENT_STATUSES = ['草稿', '待审核', '已定稿', '已提交', '已归档'] as const;
export const DOCUMENT_SORT_FIELDS = ['documentDate', 'createdAt', 'updatedAt', 'fileSize'] as const;
export type DocumentStatus = typeof DOCUMENT_STATUSES[number];
const nullableText = (length: number, label: string) => z.preprocess((value) => value ?? '', z.string().trim().max(length, `${label}不能超过 ${length} 个字符。`).transform((value) => value || null));
const nullableDate = z.preprocess((value) => value ?? '', z.string().trim().transform((value) => value || null).refine((value) => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value), '文书日期格式应为 YYYY-MM-DD。'));

export const documentInputSchema = z.object({ caseId: z.string().uuid(), title: z.string().trim().min(1, '请填写文书名称。').max(200, '文书名称不能超过 200 个字符。'), documentType: z.string().trim().min(1, '请选择或填写文书类型。').max(40, '文书类型不能超过 40 个字符。'), documentDate: nullableDate, status: z.enum(DOCUMENT_STATUSES), description: nullableText(10000, '文书描述'), notes: nullableText(10000, '备注') });
export const documentCreateSchema = documentInputSchema.extend({ uploadToken: z.string().uuid() });
export const documentUpdateSchema = documentInputSchema.extend({ id: z.string().uuid() });
export const documentIdSchema = z.object({ id: z.string().uuid() });
export const documentListSchema = z.object({ caseId: z.string().uuid().optional(), query: z.string().trim().max(200).optional().default(''), documentType: z.string().trim().max(40).optional(), status: z.enum(DOCUMENT_STATUSES).optional(), scope: z.enum(['active', 'archived', 'deleted', 'all']).optional().default('active'), sortBy: z.enum(DOCUMENT_SORT_FIELDS).optional().default('updatedAt'), sortDirection: z.enum(['asc', 'desc']).optional().default('desc'), limit: z.number().int().min(1).max(100).optional().default(50), offset: z.number().int().min(0).optional().default(0) });
export type DocumentInput = z.output<typeof documentInputSchema>; export type DocumentCreateInput = z.output<typeof documentCreateSchema>; export type DocumentUpdateInput = z.output<typeof documentUpdateSchema>; export type DocumentListRequest = z.output<typeof documentListSchema>;
export interface DocumentRecord extends DocumentInput { id: string; storageKey: string; originalFileName: string; mimeType: string | null; fileSize: number; sha256: string; archivedAt: string | null; createdAt: string; updatedAt: string; deletedAt: string | null; caseName: string; }
export interface DocumentListResult { items: DocumentRecord[]; total: number; }
export interface SelectedDocumentFile { uploadToken: string; originalFileName: string; mimeType: string | null; fileSize: number; }
export interface DocumentContent { content: string; mimeType: string; fileSize: number; }
