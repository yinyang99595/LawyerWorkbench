import { z } from 'zod';
export const EVIDENCE_TYPES = ['书证', '物证', '电子数据', '视听资料', '证人证言', '鉴定意见', '勘验笔录', '其他'] as const;
export const EVIDENCE_STATUSES = ['待整理', '已整理', '已提交', '已质证', '已归档'] as const;
export const AUTHENTICITY = ['未审查', '存疑', '基本确认', '已确认'] as const;
export const RELEVANCE = ['未评价', '相关', '关联较弱', '不相关'] as const;
export const ADMISSIBILITY = ['未评价', '存疑', '基本可采', '存在排除风险'] as const;
export const ISSUE_STATUSES = ['待分析', '分析中', '已明确', '已解决', '已归档'] as const;
export const ISSUE_PRIORITIES = ['低', '普通', '高', '紧急'] as const;
export const RELATION_TYPES = ['支持', '反驳', '中性', '待判断'] as const;
export const STRENGTHS = ['未评价', '弱', '中', '强'] as const;
const text = (max: number, label: string) => z.preprocess((v) => v ?? '', z.string().trim().max(max, `${label}不能超过 ${max} 个字符。`).transform((v) => v || null));
export const evidenceInputSchema = z.object({ caseId: z.string().uuid(), title: z.string().trim().min(1, '请填写证据名称。').max(200, '证据名称不能超过 200 个字符。'), evidenceType: z.string().trim().min(1).max(40), source: text(200, '来源'), description: text(10000, '描述'), obtainedDate: text(10, '取得日期'), status: z.enum(EVIDENCE_STATUSES), authenticityStatus: z.enum(AUTHENTICITY), relevanceStatus: z.enum(RELEVANCE), admissibilityStatus: z.enum(ADMISSIBILITY), notes: text(10000, '备注') });
export const issueInputSchema = z.object({ caseId: z.string().uuid(), title: z.string().trim().min(1, '请填写争议焦点。').max(300, '争议焦点不能超过 300 个字符。'), description: text(10000, '问题描述'), status: z.enum(ISSUE_STATUSES), priority: z.enum(ISSUE_PRIORITIES), notes: text(10000, '备注') });
export const evidenceIdSchema = z.object({ id: z.string().uuid() }); export const issueIdSchema = z.object({ id: z.string().uuid() });
export const issueEvidenceSchema = z.object({ issueId: z.string().uuid(), evidenceId: z.string().uuid(), relationType: z.enum(RELATION_TYPES), strength: z.enum(STRENGTHS), proofDescription: text(10000, '证明说明'), notes: text(10000, '备注') });
export const evidenceListSchema = z.object({ caseId: z.string().uuid(), targetId: z.string().uuid().optional(), query: z.string().trim().max(200).optional().default(''), evidenceType: z.string().optional(), status: z.enum(EVIDENCE_STATUSES).optional(), limit: z.number().int().min(1).max(100).optional().default(50), offset: z.number().int().min(0).optional().default(0) });
export const issueListSchema = z.object({ caseId: z.string().uuid(), targetId: z.string().uuid().optional(), query: z.string().trim().max(200).optional().default(''), status: z.enum(ISSUE_STATUSES).optional(), sortBy: z.enum(['updatedAt','createdAt','title','priority','status']).optional().default('updatedAt'), sortDirection: z.enum(['asc','desc']).optional().default('desc'), limit: z.number().int().min(1).max(100).optional().default(50), offset: z.number().int().min(0).optional().default(0) });
export type EvidenceInput = z.output<typeof evidenceInputSchema>; export type IssueInput = z.output<typeof issueInputSchema>;
export interface EvidenceRecord extends EvidenceInput { id: string; archivedAt: string | null; createdAt: string; updatedAt: string; deletedAt: string | null; }
export interface IssueRecord extends IssueInput { id: string; archivedAt: string | null; createdAt: string; updatedAt: string; deletedAt: string | null; evidenceCount: number; }
export interface IssueEvidenceRecord { issueId: string; evidenceId: string; issueTitle: string; evidenceTitle: string; relationType: typeof RELATION_TYPES[number]; strength: typeof STRENGTHS[number]; proofDescription: string | null; notes: string | null; }
