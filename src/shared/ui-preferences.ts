import { z } from 'zod';

export const HOME_MODULE_IDS = ['timeline', 'deadlines', 'recent-visits', 'recent-cases', 'recent-documents', 'hearings', 'quick-actions', 'stats', 'recent-materials', 'recent-clients'] as const;
export type HomeModuleId = typeof HOME_MODULE_IDS[number];

export const HOME_MODULE_LABELS: Record<HomeModuleId, string> = {
  timeline: '今日时间线',
  deadlines: '到期事项',
  'recent-visits': '最近访问',
  'recent-cases': '最近案件',
  'recent-documents': '最近文书',
  hearings: '即将开庭',
  'quick-actions': '常用操作',
  stats: '统计概览',
  'recent-materials': '最近证据与争议焦点',
  'recent-clients': '最近客户'
};

export const CASE_DETAIL_TAB_IDS = ['overview', 'documents', 'evidence', 'issues', 'matrix', 'tasks'] as const;
export type CaseDetailTabId = typeof CASE_DETAIL_TAB_IDS[number];

export const homeModuleSchema = z.object({
  id: z.enum(HOME_MODULE_IDS),
  size: z.enum(['normal', 'wide']),
  visible: z.boolean()
}).strict();

export const homeLayoutSchema = z.array(homeModuleSchema).min(1).max(24)
  .refine((rows) => HOME_MODULE_IDS.every((id) => rows.some((row) => row.id === id)), '首页布局必须包含全部模块。');

export const defaultHomeLayout = (): z.output<typeof homeLayoutSchema> => [
  { id: 'timeline', size: 'wide', visible: true },
  { id: 'deadlines', size: 'normal', visible: true },
  { id: 'quick-actions', size: 'normal', visible: true },
  { id: 'recent-cases', size: 'normal', visible: true },
  { id: 'recent-visits', size: 'normal', visible: true },
  { id: 'recent-documents', size: 'normal', visible: true },
  { id: 'hearings', size: 'normal', visible: true },
  // 统计概览只保留证据与争议焦点,与首屏 KPI 磁贴不重复。
  { id: 'stats', size: 'normal', visible: true },
  { id: 'recent-materials', size: 'normal', visible: true },
  { id: 'recent-clients', size: 'normal', visible: true }
];

export const caseMemoryRecordSchema = z.object({
  kind: z.enum(['document', 'evidence', 'task']),
  id: z.string().uuid()
}).strict();

export const caseMemorySchema = z.object({
  tab: z.enum(CASE_DETAIL_TAB_IDS),
  scrollY: z.number().int().nonnegative().max(200000).optional(),
  lastDocumentId: z.string().uuid().nullable().optional(),
  lastDocumentScrollY: z.number().int().nonnegative().max(2000000).optional(),
  readerOpen: z.boolean().optional(),
  record: caseMemoryRecordSchema.optional(),
  updatedAt: z.string().datetime()
}).strict();

export const taskDraftSchema = z.object({
  title: z.string().max(500),
  caseId: z.string().uuid().nullable().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD。').nullable().optional(),
  updatedAt: z.string().datetime()
}).strict();

export const TASK_DRAFT_LIMIT = 60;

export const tableSettingsSchema = z.object({
  density: z.enum(['comfortable', 'compact']),
  columnWidths: z.record(z.string().max(40), z.number().int().min(60).max(900))
}).strict();

export const workspaceSettingsSchema = z.object({
  railWidth: z.number().int().min(220).max(560),
  auxCollapsed: z.boolean()
}).strict();

export const caseTabsSchema = z.object({
  pinned: z.array(z.string().uuid()).max(20),
  open: z.array(z.string().uuid()).max(20),
  recentlyClosed: z.array(z.string().uuid()).max(10)
}).strict();

export const uiPreferencesSchema = z.object({
  version: z.literal(1),
  home: homeLayoutSchema,
  table: tableSettingsSchema,
  workspace: workspaceSettingsSchema,
  caseTabs: caseTabsSchema,
  caseMemory: z.record(z.string().uuid(), caseMemorySchema),
  // 早期版本没有草稿区，缺省为空以保证旧 ui-preferences.json 仍可读。
  taskDrafts: z.record(z.string().max(200), taskDraftSchema).optional().default({})
}).strict();

export const uiPreferencesPatchSchema = z.object({
  home: homeLayoutSchema.optional(),
  table: tableSettingsSchema.partial().optional(),
  workspace: workspaceSettingsSchema.partial().optional(),
  caseTabs: caseTabsSchema.partial().optional(),
  caseMemory: z.record(z.string().uuid(), caseMemorySchema).optional(),
  // 值为 null 表示删除该草稿。
  taskDrafts: z.record(z.string().max(200), taskDraftSchema.nullable()).optional()
}).strict();

export type UiPreferences = z.output<typeof uiPreferencesSchema>;
export type UiPreferencesPatch = z.output<typeof uiPreferencesPatchSchema>;
export type HomeModuleSetting = z.output<typeof homeModuleSchema>;
export type CaseMemoryEntry = z.output<typeof caseMemorySchema>;
export type CaseMemoryRecord = z.output<typeof caseMemoryRecordSchema>;
export type TaskDraft = z.output<typeof taskDraftSchema>;

export const defaultUiPreferences = (): UiPreferences => ({
  version: 1,
  home: defaultHomeLayout(),
  table: { density: 'comfortable', columnWidths: {} },
  workspace: { railWidth: 264, auxCollapsed: false },
  caseTabs: { pinned: [], open: [], recentlyClosed: [] },
  caseMemory: {},
  taskDrafts: {}
});

export const CASE_MEMORY_LIMIT = 50;