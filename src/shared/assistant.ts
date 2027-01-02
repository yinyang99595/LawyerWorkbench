import { z } from 'zod';
import { AI_SUMMARY_DISCLAIMER, aiImageInputSchema, aiModelIdSchema, type AiErrorCategory, type AiModelOption, type AiProviderId } from './ai';
import { SEARCH_SOURCE_TYPES, type SearchSourceType, type SearchIndexSummary } from './search';

export const ASSISTANT_DISCLAIMER = AI_SUMMARY_DISCLAIMER;
export const ASSISTANT_SCOPES = ['case', 'workspace'] as const;
export type AssistantScope = (typeof ASSISTANT_SCOPES)[number];

export const ASSISTANT_TOOL_NAMES = [
  'search_workspace',
  'search_case_files',
  'get_case_overview',
  'get_material_content',
  'list_schedule',
  'list_tasks'
] as const;
export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

export const assistantRequestBaseFields = {
  scope: z.enum(ASSISTANT_SCOPES),
  caseId: z.string().uuid().nullable().optional(),
  query: z.string().trim().min(1, '请输入问题。').max(4000, '问题过长，请控制在 4000 字以内。'),
  model: aiModelIdSchema,
  selectedDocumentIds: z.array(z.string().uuid()).max(20, '一次最多指定 20 份文书。').default([]),
  selectedEvidenceIds: z.array(z.string().uuid()).max(20, '一次最多指定 20 项证据。').default([]),
  // 图片只在本次请求内存中传递：纯 base64 + 受支持 MIME，禁止文件路径；数量上限由本地/模型限制与应用层双层校验。
  images: z.array(aiImageInputSchema).max(6, '一次最多附加 6 张图片。').default([])
};

function refineAssistantRequest(
  value: { scope: AssistantScope; caseId?: string | null; selectedDocumentIds: string[]; selectedEvidenceIds: string[] },
  ctx: z.RefinementCtx
): void {
  if (value.scope === 'case' && !value.caseId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['caseId'], message: '当前案件作用域需要指定案件。' });
  }
  if ((value.selectedDocumentIds.length > 0 || value.selectedEvidenceIds.length > 0) && !value.caseId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['caseId'], message: '指定材料时需要先选择所属案件。' });
  }
}
const baseShape = assistantRequestBaseFields as unknown as {
  scope: z.ZodType<AssistantScope>;
  caseId: z.ZodType<string | null | undefined>;
  query: z.ZodType<string>;
  model: z.ZodType<string>;
  selectedDocumentIds: z.ZodType<string[]>;
  selectedEvidenceIds: z.ZodType<string[]>;
  images: z.ZodType<import('./ai').AiImageInput[]>;
};

export const assistantRequestSchema = z.object(baseShape).strict().superRefine(refineAssistantRequest);
export const assistantStartSchema = z.object({
  ...baseShape,
  requestId: z.string().uuid()
}).strict().superRefine(refineAssistantRequest);
export const assistantOptionsSchema = z.object({ caseId: z.string().uuid().nullable().optional() }).strict();
export const assistantHistorySchema = z.object({
  scope: z.enum(ASSISTANT_SCOPES),
  caseId: z.string().uuid().nullable().optional()
}).strict().superRefine((value, ctx) => {
  if (value.scope === 'case' && !value.caseId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['caseId'], message: '当前案件作用域需要指定案件。' });
  }
});
export const assistantCancelSchema = z.object({ requestId: z.string().uuid() }).strict();

export type AssistantRequestInput = z.input<typeof assistantRequestSchema>;
export type AssistantRequest = z.output<typeof assistantRequestSchema>;
export type AssistantStartInput = z.input<typeof assistantStartSchema>;
export type AssistantStartPayload = z.output<typeof assistantStartSchema>;
export type AssistantHistoryInput = z.input<typeof assistantHistorySchema>;

export interface AssistantSourceCandidate {
  sourceType: SearchSourceType;
  sourceId: string;
  chunkIndex: number;
  title: string;
  caseId: string | null;
  caseName: string | null;
  locator: string;
  excerpt: string;
}

export interface AssistantSource extends AssistantSourceCandidate {
  number: number;
  /** 稳定本地来源键：sourceType:sourceId:chunkIndex。 */
  key: string;
}

export interface AssistantPrepared {
  mode: 'local' | 'deepseek';
  configured: boolean;
  systemPrompt: string | null;
  userPrompt: string | null;
  /** 纯本地查询直接生成的答案（含 [S#] 来源编号），不调用 AI 服务。 */
  localAnswer: string | null;
  sources: AssistantSource[];
  model: string;
  disclaimer: typeof ASSISTANT_DISCLAIMER;
}

/** 兼容旧持久化记录：'deepseek' 仅表示 AI 生成模式，不再代表具体厂商。 */
export type AssistantMessageMode = 'local' | 'deepseek';

export interface AssistantMessageView {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'streaming' | 'complete' | 'stopped' | 'error';
  mode: AssistantMessageMode;
  sources: AssistantSource[];
  citedNumbers: number[];
  invalidNumbers: number[];
  unverifiedCount: number;
  /** 历史用户消息只保留本次附带的图片张数；不保存原图、缩略图或文件名，重新打开不能重发。 */
  imageCount?: number;
  createdAt: string;
}

export interface AssistantHistory {
  threadId: string | null;
  messages: AssistantMessageView[];
}

export interface AssistantOptions {
  configured: boolean;
  provider: AiProviderId;
  providerLabel: string;
  baseUrl: string;
  defaultModel: string;
  models: ReadonlyArray<AiModelOption>;
  caseId: string | null;
  caseName: string | null;
  documents: Array<{ id: string; title: string; documentType: string; readable: boolean; reason?: string }>;
  evidence: Array<{ id: string; title: string; evidenceType: string }>;
  disclaimer: typeof ASSISTANT_DISCLAIMER;
}

export type AssistantStartResult =
  | { kind: 'started'; requestId: string }
  | { kind: 'completed'; requestId: string; message: AssistantMessageView }
  | { kind: 'error'; category: AiErrorCategory | 'validation'; message: string };

export type AssistantEvent = { requestId: string } & (
  | { type: 'status'; stage: string; message: string }
  | { type: 'delta'; text: string }
  | { type: 'complete'; message: AssistantMessageView }
  | { type: 'cancelled'; message: AssistantMessageView }
  | { type: 'error'; category: AiErrorCategory; message: string }
);

export interface CitationValidationResult {
  sanitizedText: string;
  citedNumbers: number[];
  invalidNumbers: number[];
  unverifiedCount: number;
}

export const ASSISTANT_SOURCE_TYPES = SEARCH_SOURCE_TYPES;
export type AssistantSourceType = SearchSourceType;
export type AssistantRebuildResult = SearchIndexSummary;