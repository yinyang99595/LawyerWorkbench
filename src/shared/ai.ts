import { z } from 'zod';

// 核对日期：2026-12-27。官方文档：https://api-docs.deepseek.com/ 与 /quick_start/pricing
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEEPSEEK_DOCS_VERIFIED_ON = '2026-12-27';
export const DEEPSEEK_MODEL_IDS = ['deepseek-flash', 'deepseek-v4-pro'] as const;
export type DeepSeekModel = typeof DEEPSEEK_MODEL_IDS[number];
export const DEEPSEEK_MODEL_OPTIONS: ReadonlyArray<{ value: DeepSeekModel; label: string }> = [
  { value: 'deepseek-flash', label: 'deepseek-flash（快速，推荐）' },
  { value: 'deepseek-v4-pro', label: 'deepseek-v4-pro（更强，较慢）' }
];

const optionalApiKey = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() : value ?? ''),
  z.string().max(400, 'API Key 过长。').refine((value) => value === '' || !/\s/.test(value), 'API Key 中不能包含空白字符。')
);
const baseUrlSchema = z.string().trim().min(1, '请填写 API 地址。').max(500, 'API 地址过长。')
  .transform((value) => value.replace(/\/+$/, ''))
  .refine((value) => isAllowedBaseUrl(value), 'API 地址必须使用 HTTPS；仅本机测试地址允许 HTTP。');
const modelSchema = z.enum(DEEPSEEK_MODEL_IDS);

export const aiConfigSaveSchema = z.object({ baseUrl: baseUrlSchema, model: modelSchema, apiKey: optionalApiKey.optional().default('') });
export const aiConnectionTestSchema = z.object({ baseUrl: baseUrlSchema.optional(), model: modelSchema.optional(), apiKey: optionalApiKey.optional().default('') });

export interface AiConfigView {
  provider: 'deepseek';
  baseUrl: string;
  defaultBaseUrl: string;
  model: DeepSeekModel;
  models: ReadonlyArray<{ value: DeepSeekModel; label: string }>;
  configured: boolean;
  secureStorageAvailable: boolean;
  docsVerifiedOn: string;
}
export type AiConfigSaveInput = z.output<typeof aiConfigSaveSchema>;
export type AiConnectionTestInput = z.output<typeof aiConnectionTestSchema>;
export type AiErrorCategory = 'auth' | 'balance' | 'model' | 'network' | 'rate_limit' | 'config' | 'cancelled' | 'response' | 'validation';
export interface AiConnectionTestResult { ok: boolean; category?: AiErrorCategory; message: string; }

export const SUMMARY_FIELDS = [
  { key: 'caseName', label: '案件名称', defaultSelected: true },
  { key: 'caseNumber', label: '案号', defaultSelected: true },
  { key: 'caseType', label: '案件类型', defaultSelected: true },
  { key: 'status', label: '案件状态', defaultSelected: true },
  { key: 'court', label: '法院', defaultSelected: true },
  { key: 'judge', label: '承办法官', defaultSelected: true },
  { key: 'filingDate', label: '立案日期', defaultSelected: true },
  { key: 'hearingDate', label: '开庭日期', defaultSelected: true },
  { key: 'amount', label: '涉案金额', defaultSelected: true },
  { key: 'description', label: '案件描述', defaultSelected: true },
  { key: 'notes', label: '案件备注（内部，默认不发送）', defaultSelected: false }
] as const;
export const SUMMARY_FIELD_KEYS = SUMMARY_FIELDS.map((field) => field.key) as [typeof SUMMARY_FIELDS[number]['key'], ...Array<typeof SUMMARY_FIELDS[number]['key']>];
export type SummaryFieldKey = typeof SUMMARY_FIELDS[number]['key'];

export const summarySelectionSchema = z.object({
  caseId: z.string().uuid(),
  model: modelSchema,
  fields: z.array(z.enum(SUMMARY_FIELD_KEYS)).max(20).default([]),
  documentIds: z.array(z.string().uuid()).max(50).default([]),
  evidenceIds: z.array(z.string().uuid()).max(50).default([])
});
export const summaryGenerateSchema = summarySelectionSchema.extend({
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  requestId: z.string().uuid()
});
export const aiCancelSummarySchema = z.object({ requestId: z.string().uuid() });
export type SummarySelectionInput = z.output<typeof summarySelectionSchema>;
export type SummaryGenerateInput = z.output<typeof summaryGenerateSchema>;

export interface SummaryFieldOption { key: SummaryFieldKey; label: string; value: string; selectable: boolean; defaultSelected: boolean; }
export interface SummaryDocumentOption { id: string; title: string; documentType: string; documentDate: string | null; readable: boolean; reason?: string; }
export interface SummaryEvidenceOption { id: string; title: string; evidenceType: string; source: string | null; obtainedDate: string | null; description: string | null; }
export interface SummaryOptions {
  caseId: string;
  caseName: string;
  fields: SummaryFieldOption[];
  documents: SummaryDocumentOption[];
  evidence: SummaryEvidenceOption[];
  configured: boolean;
  baseUrl: string;
  defaultModel: DeepSeekModel;
  models: ReadonlyArray<{ value: DeepSeekModel; label: string }>;
}

export type SummarySourceKind = 'field' | 'document' | 'evidence';
export interface SummarySource {
  number: number;
  key: string;
  kind: SummarySourceKind;
  /** 案件字段键、文书 ID 或证据 ID，用于点回原文。 */
  targetId: string;
  field?: SummaryFieldKey;
  label: string;
  preview: string;
}
export interface SummaryPreview {
  provider: 'deepseek';
  providerLabel: string;
  baseUrl: string;
  endpoint: string;
  model: DeepSeekModel;
  systemPrompt: string;
  userPrompt: string;
  sources: SummarySource[];
  contentHash: string;
}
export interface SummaryPreviewResult { preview: SummaryPreview | null; }
export interface SummaryCitation { number: number; key: string; kind: SummarySourceKind; targetId: string; field?: SummaryFieldKey; label: string; }
export interface SummaryStatement { text: string; citations: SummaryCitation[]; needsVerification: boolean; note?: string; }
export interface SummaryKeyDate { date: string; text: string; citations: SummaryCitation[]; needsVerification: boolean; note?: string; }
export interface SummaryConflictPosition { text: string; citations: SummaryCitation[]; needsVerification: boolean; note?: string; }
export interface SummaryConflict { topic: string; positions: SummaryConflictPosition[]; needsVerification: boolean; }
export interface CaseSummaryDraft {
  caseId: string;
  model: DeepSeekModel;
  generatedAt: string;
  knownFacts: SummaryStatement[];
  conflicts: SummaryConflict[];
  keyDates: SummaryKeyDate[];
  unverified: SummaryStatement[];
  legalBasis: string[];
  sources: SummarySource[];
  disclaimer: 'AI 生成内容 / 草稿，需要人工审核';
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}

export const AI_SUMMARY_DISCLAIMER = 'AI 生成内容 / 草稿，需要人工审核' as const;

export interface SummaryGenerateResult {
  ok: boolean;
  result?: CaseSummaryDraft;
  error?: { category: string; message: string };
}

export function isAllowedBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    if (url.protocol !== 'http:') return false;
    return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname);
  } catch { return false; }
}

export function chatCompletionsEndpoint(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/, '');
  return normalized.endsWith('/chat/completions') ? normalized : `${normalized}/chat/completions`;
}