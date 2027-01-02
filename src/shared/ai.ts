import { z } from 'zod';

/**
 * 已核实并接入的 AI 厂商 profile。
 * 核对日期：2026-12-31。新增厂商前必须先从官方文档核实端点、模型与参数能力，
 * 不得加入“即将支持”类占位项。
 */
export const AI_PROVIDER_IDS = ['deepseek', 'openai', 'anthropic', 'gemini', 'qwen', 'kimi', 'zhipu'] as const;
export type AiProviderId = typeof AI_PROVIDER_IDS[number];
export type AiProviderProtocol = 'openai' | 'openai-compatible' | 'anthropic' | 'gemini';

/** 本地默认图片限制（最终有效限制取官方能力与本地限制中更严格的值）。 */
export const AI_IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type AiImageMediaType = typeof AI_IMAGE_MEDIA_TYPES[number];
export const AI_IMAGE_LOCAL_LIMITS = {
  maxImages: 6,
  maxImageBytes: 8 * 1024 * 1024,
  maxTotalImageBytes: 24 * 1024 * 1024,
  mediaTypes: AI_IMAGE_MEDIA_TYPES
} as const;

/** 逐模型图片输入能力核对日期（官方文档，2027-01-02）。 */
export const AI_IMAGE_VERIFIED_ON = '2027-01-02';

/** 传给主进程的单张图片：只接受受支持的 MIME 与 base64 数据，不接受任何文件路径。 */
export const aiImageInputSchema = z.object({
  mediaType: z.enum(AI_IMAGE_MEDIA_TYPES),
  dataBase64: z.string().min(1).max(12_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/, '图片数据必须是标准 base64。')
}).strict();
export type AiImageInput = z.output<typeof aiImageInputSchema>;

export interface AiImageLimits {
  maxImages: number;
  maxImageBytes: number;
  maxTotalImageBytes: number;
  mediaTypes: ReadonlyArray<AiImageMediaType>;
}

export interface AiModelOption {
  value: string;
  label: string;
  /** 是否支持发送 DeepSeek/Kimi/Anthropic 风格的 thinking:{type:'disabled'} 参数。 */
  supportsThinkingDisabled?: boolean;
  /** 是否支持发送 OpenAI 兼容的 response_format:{type:'json_object'}。 */
  supportsJsonObject?: boolean;
  /** OpenAI 官方推理模型支持 reasoning_effort；未知或自定义模型保守不发送。 */
  supportsReasoningEffort?: boolean;
  /** Anthropic 思考始终开启的模型：不能发送 disabled，只能降低 effort。 */
  thinkingAlwaysOn?: boolean;
  /** Gemini 3 系列支持 thinkingLevel 控制。 */
  supportsThinkingLevel?: boolean;
  /** 是否已按官方文档核实支持图片输入；缺省或 false 时禁止带图发送。 */
  supportsImageInput?: boolean;
  /** 图片输入能力的官方文档核对日期（YYYY-MM-DD）。 */
  imageInputVerifiedOn?: string;
  /** 官方声明的单次图片数量上限（与本地上限取更严格值）。 */
  maxImagesPerRequest?: number;
  /** 官方声明的单张图片字节上限（与本地上限取更严格值）。 */
  maxImageBytes?: number;
  /** 官方声明的单次图片总字节上限（与本地上限取更严格值）。 */
  maxTotalImageBytes?: number;
  /** 官方声明的图片格式（与本地 PNG/JPEG/WebP 取交集）。 */
  supportedImageMediaTypes?: ReadonlyArray<AiImageMediaType>;
}

export interface AiProviderProfile {
  id: AiProviderId;
  displayName: string;
  baseUrl: string;
  defaultModel: string;
  models: ReadonlyArray<AiModelOption>;
  docsUrl: string;
  docsVerifiedOn: string;
  protocol: AiProviderProtocol;
}

// 兼容旧导出：DeepSeek 模型类型与常量继续保留，旧用户升级后无感。
export type DeepSeekModel = string;

export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEEPSEEK_DOCS_URL = 'https://api-docs.deepseek.com/';
export const DEEPSEEK_DOCS_VERIFIED_ON = '2026-12-31';
export const DEEPSEEK_MODEL_IDS = ['deepseek-flash', 'deepseek-v4-pro'] as const;
/**
 * 图片输入核对（2027-01-02）：
 * - deepseek-flash：官方《图像理解》支持 JPEG/PNG/GIF/WebP，单图 ≤32 MiB、单请求 ≤600 张；本地限制更严格。
 * - deepseek-v4-pro：官方《模型 & 价格》「图像理解：不支持」。
 */
export const DEEPSEEK_MODEL_OPTIONS: ReadonlyArray<AiModelOption> = [
  { value: 'deepseek-flash', label: 'deepseek-flash（快速，推荐）', supportsThinkingDisabled: true, supportsJsonObject: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON },
  { value: 'deepseek-v4-pro', label: 'deepseek-v4-pro（更强，较慢）', supportsThinkingDisabled: true, supportsJsonObject: true, supportsImageInput: false, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON }
];

export const QWEN_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
export const QWEN_DOCS_URL = 'https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions';
export const QWEN_DOCS_VERIFIED_ON = '2026-12-31';
/** 图片输入核对（2027-01-02）：官方《文本生成与视觉理解》两模型均支持图像输入（最大图片数 2048）；本地限制更严格。 */
export const QWEN_MODEL_OPTIONS: ReadonlyArray<AiModelOption> = [
  { value: 'qwen3.8-flash', label: 'qwen3.8-flash（快速，推荐）', supportsThinkingDisabled: false, supportsJsonObject: false, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON },
  { value: 'qwen4-max', label: 'qwen4-max（更强，较慢）', supportsThinkingDisabled: false, supportsJsonObject: false, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON }
];

export const KIMI_BASE_URL = 'https://api.moonshot.cn/v1';
export const KIMI_DOCS_URL = 'https://platform.moonshot.cn/docs/api/chat';
export const KIMI_DOCS_VERIFIED_ON = '2026-12-31';
/** 图片输入核对（2027-01-02）：Kimi 视觉模型文档支持 kimi-k2.6 / kimi-k2.5 的 base64 图片输入，无图片张数上限；本地限制更严格。 */
export const KIMI_MODEL_OPTIONS: ReadonlyArray<AiModelOption> = [
  { value: 'kimi-k2.6', label: 'kimi-k2.6（快速，推荐）', supportsThinkingDisabled: true, supportsJsonObject: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON },
  { value: 'kimi-k2.5', label: 'kimi-k2.5（多模态，较强）', supportsThinkingDisabled: true, supportsJsonObject: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON }
];

export const ZHIPU_BASE_URL = 'https://open.bigmodel.cn/api/paas/v4';
export const ZHIPU_DOCS_URL = 'https://docs.bigmodel.cn/cn/guide/develop/openai/introduction';
export const ZHIPU_DOCS_VERIFIED_ON = '2026-12-31';
/**
 * 图片输入核对（2027-01-02）：智谱官方文档 glm-5.3-flash / glm-5.4 支持 image_url（URL 或 Base64）；
 * 支持 jpg/jpeg/png（不含 WebP），单张图片小于 5 MB；GLM-5.3-Flash 系列最多 50 张。
 */
export const ZHIPU_MODEL_OPTIONS: ReadonlyArray<AiModelOption> = [
  { value: 'glm-5.3-flash', label: 'glm-5.3-flash（快速，推荐）', supportsThinkingDisabled: false, supportsJsonObject: false, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON, maxImagesPerRequest: 50, maxImageBytes: 5 * 1024 * 1024, supportedImageMediaTypes: ['image/png', 'image/jpeg'] },
  { value: 'glm-5.4', label: 'glm-5.4（更强，较慢）', supportsThinkingDisabled: false, supportsJsonObject: false, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON, maxImageBytes: 5 * 1024 * 1024, supportedImageMediaTypes: ['image/png', 'image/jpeg'] }
];

export const OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const OPENAI_DOCS_URL = 'https://developers.openai.com/api/docs/models';
export const OPENAI_DOCS_VERIFIED_ON = '2026-12-31';
/** 图片输入核对（2027-01-02）：OpenAI 官方模型页/发布说明三模型均接受文本与图片输入；本地限制更严格。 */
export const OPENAI_MODEL_OPTIONS: ReadonlyArray<AiModelOption> = [
  { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol（均衡，推荐）', supportsJsonObject: true, supportsReasoningEffort: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON },
  { value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra（旗舰，较慢）', supportsJsonObject: true, supportsReasoningEffort: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON },
  { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra（快速）', supportsJsonObject: true, supportsReasoningEffort: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON }
];

export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';
export const ANTHROPIC_DOCS_URL = 'https://platform.claude.com/docs/en/api/messages/create';
export const ANTHROPIC_DOCS_VERIFIED_ON = '2026-12-31';
/**
 * 图片输入核对（2027-01-02）：Anthropic Vision 文档与三模型公开资料均支持图片输入（JPEG/PNG/GIF/WebP）；
 * 官方 Claude API 单张图片上限 10 MB（base64 文本），折算原始文件约 7.5 MiB，比本地 8 MiB 更严格；单请求最多 600 张。
 */
const ANTHROPIC_IMAGE_MAX_BYTES = 7_864_320;
export const ANTHROPIC_MODEL_OPTIONS: ReadonlyArray<AiModelOption> = [
  { value: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6（均衡，推荐）', thinkingAlwaysOn: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON, maxImagesPerRequest: 600, maxImageBytes: ANTHROPIC_IMAGE_MAX_BYTES },
  { value: 'claude-opus-5-6', label: 'Claude Opus 5.6（更强，较慢）', thinkingAlwaysOn: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON, maxImagesPerRequest: 600, maxImageBytes: ANTHROPIC_IMAGE_MAX_BYTES },
  { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5（快速，经济）', supportsThinkingDisabled: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON, maxImagesPerRequest: 600, maxImageBytes: ANTHROPIC_IMAGE_MAX_BYTES }
];

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_DOCS_URL = 'https://ai.google.dev/gemini-api/docs/models';
export const GEMINI_DOCS_VERIFIED_ON = '2026-12-31';
/** 图片输入核对（2027-01-02）：Google 官方文档三模型输入均含图片；内嵌 256 MB、每提示 3000 张，本地限制更严格。 */
export const GEMINI_MODEL_OPTIONS: ReadonlyArray<AiModelOption> = [
  { value: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash（推荐）', supportsThinkingLevel: true, supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON },
  { value: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash（稳定）', supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON },
  { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite（快速，经济）', supportsImageInput: true, imageInputVerifiedOn: AI_IMAGE_VERIFIED_ON }
];

export const AI_PROVIDER_PROFILES: ReadonlyArray<AiProviderProfile> = [
  {
    id: 'deepseek',
    displayName: 'DeepSeek',
    baseUrl: DEEPSEEK_BASE_URL,
    defaultModel: 'deepseek-flash',
    models: DEEPSEEK_MODEL_OPTIONS,
    docsUrl: DEEPSEEK_DOCS_URL,
    docsVerifiedOn: DEEPSEEK_DOCS_VERIFIED_ON,
    protocol: 'openai-compatible'
  },
  {
    id: 'openai',
    displayName: 'OpenAI',
    baseUrl: OPENAI_BASE_URL,
    defaultModel: 'gpt-6.2-sol',
    models: OPENAI_MODEL_OPTIONS,
    docsUrl: OPENAI_DOCS_URL,
    docsVerifiedOn: OPENAI_DOCS_VERIFIED_ON,
    protocol: 'openai'
  },
  {
    id: 'anthropic',
    displayName: 'Anthropic Claude',
    baseUrl: ANTHROPIC_BASE_URL,
    defaultModel: 'claude-sonnet-5-6',
    models: ANTHROPIC_MODEL_OPTIONS,
    docsUrl: ANTHROPIC_DOCS_URL,
    docsVerifiedOn: ANTHROPIC_DOCS_VERIFIED_ON,
    protocol: 'anthropic'
  },
  {
    id: 'gemini',
    displayName: 'Google Gemini',
    baseUrl: GEMINI_BASE_URL,
    defaultModel: 'gemini-3.8-flash',
    models: GEMINI_MODEL_OPTIONS,
    docsUrl: GEMINI_DOCS_URL,
    docsVerifiedOn: GEMINI_DOCS_VERIFIED_ON,
    protocol: 'gemini'
  },
  {
    id: 'qwen',
    displayName: '通义千问',
    baseUrl: QWEN_BASE_URL,
    defaultModel: 'qwen3.8-flash',
    models: QWEN_MODEL_OPTIONS,
    docsUrl: QWEN_DOCS_URL,
    docsVerifiedOn: QWEN_DOCS_VERIFIED_ON,
    protocol: 'openai-compatible'
  },
  {
    id: 'kimi',
    displayName: 'Kimi',
    baseUrl: KIMI_BASE_URL,
    defaultModel: 'kimi-k2.6',
    models: KIMI_MODEL_OPTIONS,
    docsUrl: KIMI_DOCS_URL,
    docsVerifiedOn: KIMI_DOCS_VERIFIED_ON,
    protocol: 'openai-compatible'
  },
  {
    id: 'zhipu',
    displayName: '智谱 GLM',
    baseUrl: ZHIPU_BASE_URL,
    defaultModel: 'glm-5.3-flash',
    models: ZHIPU_MODEL_OPTIONS,
    docsUrl: ZHIPU_DOCS_URL,
    docsVerifiedOn: ZHIPU_DOCS_VERIFIED_ON,
    protocol: 'openai-compatible'
  }
];

export function getAiProviderProfile(provider: AiProviderId): AiProviderProfile {
  const profile = AI_PROVIDER_PROFILES.find((item) => item.id === provider);
  if (!profile) throw new Error(`未知的 AI 厂商：${String(provider)}`);
  return profile;
}

/** 自定义模型 ID 能力保守处理：不发送任何厂商专属参数。 */
export function resolveModelCapabilities(provider: AiProviderId, model: string): { supportsThinkingDisabled: boolean; supportsJsonObject: boolean } {
  const option = getAiProviderProfile(provider).models.find((item) => item.value === model);
  return {
    supportsThinkingDisabled: option?.supportsThinkingDisabled ?? false,
    supportsJsonObject: option?.supportsJsonObject ?? false
  };
}

/** 完整的模型能力视图；自定义模型 ID 保守返回 false，不发送任何厂商专属参数。 */
export function resolveModelOption(provider: AiProviderId, model: string): AiModelOption {
  const option = getAiProviderProfile(provider).models.find((item) => item.value === model);
  return option ?? { value: model, label: model, supportsImageInput: false };
}

/**
 * 解析模型图片输入能力：只有官方文档已核实（supportsImageInput === true）的模型才开放带图发送；
 * 自定义或未核实模型一律不支持。最终有效限制取官方限制与本地限制中更严格的值。
 */
export function resolveModelImageCapability(provider: AiProviderId, model: string): {
  supported: boolean;
  verifiedOn: string | null;
  limits: AiImageLimits;
} {
  const option = getAiProviderProfile(provider).models.find((item) => item.value === model);
  const types = (option?.supportedImageMediaTypes ?? AI_IMAGE_MEDIA_TYPES)
    .filter((type): type is AiImageMediaType => (AI_IMAGE_MEDIA_TYPES as readonly string[]).includes(type));
  const maxImages = Math.min(AI_IMAGE_LOCAL_LIMITS.maxImages, option?.maxImagesPerRequest ?? AI_IMAGE_LOCAL_LIMITS.maxImages);
  const maxImageBytes = Math.min(AI_IMAGE_LOCAL_LIMITS.maxImageBytes, option?.maxImageBytes ?? AI_IMAGE_LOCAL_LIMITS.maxImageBytes);
  const maxTotalImageBytes = Math.min(AI_IMAGE_LOCAL_LIMITS.maxTotalImageBytes, option?.maxTotalImageBytes ?? AI_IMAGE_LOCAL_LIMITS.maxTotalImageBytes);
  return {
    supported: option?.supportsImageInput === true,
    verifiedOn: option?.imageInputVerifiedOn ?? null,
    limits: {
      maxImages,
      maxImageBytes,
      maxTotalImageBytes,
      mediaTypes: types.length > 0 ? types : AI_IMAGE_MEDIA_TYPES
    }
  };
}

export function modelsForProvider(provider: AiProviderId, savedModel?: string): ReadonlyArray<AiModelOption> {
  const profile = getAiProviderProfile(provider);
  if (!savedModel || profile.models.some((item) => item.value === savedModel)) return profile.models;
  return [...profile.models, {
    value: savedModel,
    label: `${savedModel}（自定义）`,
    supportsThinkingDisabled: false,
    supportsJsonObject: false,
    supportsImageInput: false
  }];
}

const optionalApiKey = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() : value ?? ''),
  z.string().max(400, 'API Key 过长。').refine((value) => value === '' || !/\s/.test(value), 'API Key 中不能包含空白字符。')
);
const baseUrlSchema = z.string().trim().min(1, '请填写 API 地址。').max(500, 'API 地址过长。')
  .transform((value) => value.replace(/\/+$/, ''))
  .refine((value) => isAllowedBaseUrl(value), 'API 地址必须使用 HTTPS；仅本机测试地址允许 HTTP。');
export const aiModelIdSchema = z.string().trim().min(1, '请选择或填写模型 ID。').max(120, '模型 ID 过长。')
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/, '模型 ID 只能包含字母、数字以及 . _ : / -。');
export const aiProviderIdSchema = z.enum(AI_PROVIDER_IDS);
const modelSchema = aiModelIdSchema;

export const aiConfigSaveSchema = z.object({
  provider: aiProviderIdSchema.optional(),
  baseUrl: baseUrlSchema,
  model: modelSchema,
  apiKey: optionalApiKey.optional().default('')
}).strict();
export const aiConnectionTestSchema = z.object({
  provider: aiProviderIdSchema.optional(),
  baseUrl: baseUrlSchema.optional(),
  model: modelSchema.optional(),
  apiKey: optionalApiKey.optional().default('')
}).strict();

export interface AiProviderView {
  id: AiProviderId;
  displayName: string;
  baseUrl: string;
  defaultBaseUrl: string;
  model: string;
  defaultModel: string;
  models: ReadonlyArray<AiModelOption>;
  configured: boolean;
  docsUrl: string;
  docsVerifiedOn: string;
  protocol: AiProviderProtocol;
}

export interface AiConfigView {
  version: 2;
  /** 当前生效厂商：只有保存成功后才会改变。 */
  activeProvider: AiProviderId;
  activeProviderLabel: string;
  providers: AiProviderView[];
  secureStorageAvailable: boolean;
  /** 以下字段为当前生效厂商的兼容视图，供现有调用面读取。 */
  provider: AiProviderId;
  displayName: string;
  baseUrl: string;
  defaultBaseUrl: string;
  model: string;
  models: ReadonlyArray<AiModelOption>;
  configured: boolean;
  docsUrl: string;
  docsVerifiedOn: string;
}
export type AiConfigSaveInput = z.output<typeof aiConfigSaveSchema>;
export type AiConnectionTestInput = z.output<typeof aiConnectionTestSchema>;
export type AiErrorCategory = 'auth' | 'balance' | 'model' | 'network' | 'rate_limit' | 'config' | 'cancelled' | 'response' | 'validation';
export interface AiConnectionTestResult { ok: boolean; category?: AiErrorCategory; message: string; provider?: AiProviderId; }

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
  provider: AiProviderId;
  providerLabel: string;
  baseUrl: string;
  defaultModel: string;
  models: ReadonlyArray<AiModelOption>;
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
  provider: AiProviderId;
  providerLabel: string;
  baseUrl: string;
  endpoint: string;
  model: string;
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
  model: string;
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

/** 官方端点判定：忽略末尾斜杠、OpenAI 兼容的 chat/completions 与 Anthropic 的 messages 路径。 */
export function isOfficialProviderEndpoint(provider: AiProviderId, baseUrl: string): boolean {
  const normalize = (value: string): string => value
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/messages$/i, '')
    .replace(/\/models$/i, '')
    .toLowerCase();
  return normalize(baseUrl) === normalize(getAiProviderProfile(provider).baseUrl);
}

export function providerConnectionLabel(provider: AiProviderId, baseUrl: string): string {
  const profile = getAiProviderProfile(provider);
  return isOfficialProviderEndpoint(provider, baseUrl) ? `${profile.displayName} 官方 API` : `自定义 ${profile.displayName} API 地址`;
}

/**
 * 各协议的可见请求端点：仅用于向用户展示发送预览与测试，不改变实际请求路径。
 * - openai / openai-compatible: {base}/chat/completions
 * - anthropic: {base}/messages（base 缺 /v1 时补 /v1）
 * - gemini: {base}/models/{model}:generateContent（流式时适配器改用 :streamGenerateContent?alt=sse）
 */
export function providerEndpoint(provider: AiProviderId, baseUrl: string, model: string): string {
  const profile = getAiProviderProfile(provider);
  const normalized = baseUrl.replace(/\/+$/, '');
  if (profile.protocol === 'anthropic') {
    const base = normalized.replace(/\/messages$/i, '');
    return /\/v1$/i.test(base) ? `${base}/messages` : `${base}/v1/messages`;
  }
  if (profile.protocol === 'gemini') {
    const root = normalized.replace(/\/models$/i, '');
    return `${root}/models/${encodeURIComponent(model)}:generateContent`;
  }
  return chatCompletionsEndpoint(normalized);
}
