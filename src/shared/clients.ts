import { z } from 'zod';

export const CLIENT_TYPES = ['个人', '企业', '其他组织'] as const;
export const CLIENT_SORT_FIELDS = ['name', 'createdAt', 'updatedAt', 'caseCount'] as const;
export type ClientType = typeof CLIENT_TYPES[number] | (string & {});

const nullableText = (maxLength: number, label: string) => z.preprocess((value) => value ?? '', z.string().trim().max(maxLength, `${label}不能超过 ${maxLength} 个字符。`).transform((value) => value || null));

export const clientInputSchema = z.object({
  name: z.string().trim().min(1, '请填写客户名称。').max(200, '客户名称不能超过 200 个字符。'),
  clientType: z.string().trim().min(1, '请选择或填写客户类型。').max(40, '客户类型不能超过 40 个字符。'),
  phone: nullableText(40, '电话').refine((value) => value === null || /^[0-9+()\- .]{3,40}$/.test(value), '电话号码格式不正确。'),
  email: nullableText(254, '邮箱').refine((value) => value === null || z.string().email().safeParse(value).success, '邮箱格式不正确。'),
  address: nullableText(500, '地址'),
  notes: nullableText(10000, '备注')
});

export const clientCreateSchema = clientInputSchema;
export const clientUpdateSchema = clientInputSchema.extend({ id: z.string().uuid() });
export const clientIdSchema = z.object({ id: z.string().uuid() });
export const clientListSchema = z.object({
  query: z.string().trim().max(200).optional().default(''),
  clientType: z.string().trim().max(40).optional(),
  scope: z.enum(['active', 'archived', 'deleted', 'all']).optional().default('active'),
  sortBy: z.enum(CLIENT_SORT_FIELDS).optional().default('updatedAt'),
  sortDirection: z.enum(['asc', 'desc']).optional().default('desc'),
  limit: z.number().int().min(1).max(100).optional().default(50),
  offset: z.number().int().min(0).optional().default(0)
});
export const caseClientSelectionSchema = z.object({ caseId: z.string().uuid(), clientId: z.string().uuid().nullable() });

export type ClientInput = z.output<typeof clientInputSchema>;
export type ClientCreateInput = z.output<typeof clientCreateSchema>;
export type ClientUpdateInput = z.output<typeof clientUpdateSchema>;
export type ClientListRequest = z.output<typeof clientListSchema>;

export interface ClientRecord extends ClientInput {
  id: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  caseCount: number;
}

export interface ClientListResult { items: ClientRecord[]; total: number; }
export interface ClientCaseRecord { id: string; caseName: string; caseNumber: string | null; caseType: string; status: string; updatedAt: string; deletedAt: string | null; }
export interface ClientDashboard { totalClientCount: number; recentCreatedClients: ClientRecord[]; recentUpdatedClients: ClientRecord[]; }
