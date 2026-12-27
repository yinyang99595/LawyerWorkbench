import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import {
  ASSISTANT_TOOL_NAMES,
  type AssistantSourceCandidate,
  type AssistantToolName
} from '../../shared/assistant';
import { SEARCH_SOURCE_TYPES } from '../../shared/search';
import { TASK_STATUSES } from '../../shared/tasks';
import type { DatabaseService } from '../database/database-connection';
import type { ApplicationLogger } from '../logging/logger';
import type {
  CaseOverview,
  ListScheduleOptions,
  MaterialContentResult,
  RetrievalService,
  ScheduleItem,
  TaskListItem
} from './retrieval-service';

export type ToolContext = {
  scope: 'case' | 'workspace';
  caseId: string | null;
};

export type ToolData =
  | { kind: 'chunks'; chunks: Array<{ sourceType: AssistantSourceCandidate['sourceType']; sourceId: string; title: string; caseName: string | null; locator: string; excerpt: string }> }
  | { kind: 'case_overview'; overview: CaseOverview }
  | { kind: 'material'; material: MaterialContentResult }
  | { kind: 'tasks'; items: TaskListItem[] }
  | { kind: 'schedule'; items: ScheduleItem[] };

export interface ToolCallResult {
  name: AssistantToolName;
  text: string;
  candidates: AssistantSourceCandidate[];
  data: ToolData;
  auditSummary: string;
  durationMs: number;
}

export class ToolExecutionError extends Error {
  public constructor(message: string, public readonly code: 'validation' | 'not_found' | 'denied' | 'failed' = 'failed') {
    super(message);
    this.name = 'ToolExecutionError';
  }
}

const uuid = z.string().uuid();
const dateText = z.string().trim().min(1).max(40).refine((value) => Number.isFinite(Date.parse(value)), '日期格式无效。');

const schemas = {
  search_workspace: z.object({
    query: z.string().trim().min(1, '检索词不能为空。').max(500, '检索词过长。'),
    limit: z.number().int().min(1).max(12).optional().default(6)
  }).strict(),
  search_case_files: z.object({
    caseId: uuid.optional(),
    query: z.string().trim().max(500, '检索词过长。').optional().default(''),
    limit: z.number().int().min(1).max(12).optional().default(8)
  }).strict(),
  get_case_overview: z.object({ caseId: uuid.optional() }).strict(),
  get_material_content: z.object({
    sourceType: z.enum(SEARCH_SOURCE_TYPES),
    sourceId: uuid,
    caseId: uuid.nullable().optional(),
    maxChars: z.number().int().min(200).max(12000).optional().default(6000),
    omitNotes: z.boolean().optional().default(false)
  }).strict(),
  list_schedule: z.object({
    from: dateText.optional(),
    to: dateText.optional(),
    caseId: uuid.nullable().optional(),
    limit: z.number().int().min(1).max(50).optional().default(20)
  }).strict(),
  list_tasks: z.object({
    caseId: uuid.nullable().optional(),
    status: z.enum(TASK_STATUSES).optional(),
    limit: z.number().int().min(1).max(50).optional().default(20)
  }).strict()
} as const;

type ToolArgsMap = { [K in AssistantToolName]: z.output<typeof schemas[K]> };

interface ToolDefinition<K extends AssistantToolName> {
  name: K;
  kind: 'read';
  description: string;
  execute(args: ToolArgsMap[K], context: ToolContext): Promise<Omit<ToolCallResult, 'name' | 'durationMs'>>;
}

const TOOL_DESCRIPTIONS: Record<AssistantToolName, string> = {
  search_workspace: '检索整个工作台已建立索引的案件、客户、文书、证据、争议焦点、任务和日程片段，跨案件全库检索。',
  search_case_files: '在指定案件内检索文书、证据、争议焦点、任务、日程和案件信息片段。',
  get_case_overview: '读取指定案件的基本信息与材料数量概览。',
  get_material_content: '读取一份文书、证据、案件、争议焦点、任务或日程的已索引文本内容。',
  list_schedule: '列出指定时间范围内的日程、任务截止日期和开庭安排。',
  list_tasks: '列出待处理/进行中（或指定状态）的任务。'
};

/**
 * 只读工具注册表。MVP 仅允许 6 个本地只读工具，不包含外部法条检索或任何写操作。
 */
export class ToolRegistry {
  private readonly definitions: { [K in AssistantToolName]: ToolDefinition<K> };

  public constructor(
    private readonly retrieval: RetrievalService,
    private readonly database: DatabaseService,
    private readonly logger?: ApplicationLogger
  ) {
    this.definitions = {
      search_workspace: {
        name: 'search_workspace', kind: 'read', description: TOOL_DESCRIPTIONS.search_workspace,
        execute: async (args, context) => this.searchWorkspace(args, context)
      },
      search_case_files: {
        name: 'search_case_files', kind: 'read', description: TOOL_DESCRIPTIONS.search_case_files,
        execute: async (args, context) => this.searchCaseFiles(args, context)
      },
      get_case_overview: {
        name: 'get_case_overview', kind: 'read', description: TOOL_DESCRIPTIONS.get_case_overview,
        execute: async (args, context) => this.getCaseOverview(args, context)
      },
      get_material_content: {
        name: 'get_material_content', kind: 'read', description: TOOL_DESCRIPTIONS.get_material_content,
        execute: async (args, context) => this.getMaterialContent(args, context)
      },
      list_schedule: {
        name: 'list_schedule', kind: 'read', description: TOOL_DESCRIPTIONS.list_schedule,
        execute: async (args, context) => this.listSchedule(args, context)
      },
      list_tasks: {
        name: 'list_tasks', kind: 'read', description: TOOL_DESCRIPTIONS.list_tasks,
        execute: async (args, context) => this.listTasks(args, context)
      }
    };
  }

  public names(): AssistantToolName[] {
    return [...ASSISTANT_TOOL_NAMES];
  }

  public getReadOnlyDescriptions(): Array<{ name: AssistantToolName; kind: 'read'; description: string }> {
    return ASSISTANT_TOOL_NAMES.map((name) => ({ name, kind: 'read', description: TOOL_DESCRIPTIONS[name] }));
  }

  public async call<K extends AssistantToolName>(name: K, rawArgs: unknown, context: ToolContext): Promise<ToolCallResult> {
    const definition = this.definitions[name] as ToolDefinition<K> | undefined;
    if (!definition) throw new ToolExecutionError(`未注册的本地工具：${String(name)}。`, 'denied');
    const started = Date.now();
    let auditSummary = '';
    try {
      const args = schemas[name].parse(rawArgs) as ToolArgsMap[K];
      const result = await definition.execute(args, context);
      auditSummary = result.auditSummary;
      await this.audit(name, context, 'completed', auditSummary, Date.now() - started);
      await this.logger?.write('info', 'assistant_tool_completed', `${name};${auditSummary};durationMs=${Date.now() - started}`);
      return { ...result, name, durationMs: Date.now() - started };
    } catch (error) {
      const message = error instanceof ZodError
        ? error.issues[0]?.message ?? '工具参数无效。'
        : error instanceof Error ? error.message : '工具执行失败。';
      const toolError = error instanceof ToolExecutionError ? error : new ToolExecutionError(message, error instanceof ZodError ? 'validation' : 'failed');
      auditSummary = `error=${toolError.code};queryRedacted=true`;
      await this.audit(name, context, toolError.code === 'denied' ? 'denied' : 'failed', auditSummary, Date.now() - started)
        .catch(() => undefined);
      await this.logger?.write('warn', 'assistant_tool_failed', `${name};${auditSummary};durationMs=${Date.now() - started}`);
      throw toolError;
    }
  }

  private async searchWorkspace(args: ToolArgsMap['search_workspace'], context: ToolContext): Promise<Omit<ToolCallResult, 'name' | 'durationMs'>> {
    if (context.scope === 'case') {
      throw new ToolExecutionError('当前案件作用域不能使用全工作台检索，请改用案件内检索。', 'denied');
    }
    const chunks = await this.retrieval.searchWorkspace(args.query, { limit: args.limit });
    const text = formatChunks(chunks);
    return {
      text,
      candidates: chunks.map((chunk) => stripChunk(chunk)),
      data: { kind: 'chunks', chunks: chunks.map((chunk) => ({ sourceType: chunk.sourceType, sourceId: chunk.sourceId, title: chunk.title, caseName: chunk.caseName, locator: chunk.locator, excerpt: chunk.excerpt })) },
      auditSummary: `results=${chunks.length};scope=workspace`
    };
  }

  private async searchCaseFiles(args: ToolArgsMap['search_case_files'], context: ToolContext): Promise<Omit<ToolCallResult, 'name' | 'durationMs'>> {
    const caseId = this.resolveScopedCaseId(args.caseId, context);
    if (!caseId) throw new ToolExecutionError('检索案件文件需要指定案件。', 'validation');
    const overview = await this.retrieval.getCaseOverview(caseId);
    if (!overview) throw new ToolExecutionError('案件不存在、已归档或已删除。', 'not_found');
    const chunks = await this.retrieval.searchCaseFiles(caseId, args.query, { limit: args.limit });
    const text = `案件：${overview.caseName}\n${formatChunks(chunks)}`;
    return {
      text,
      candidates: chunks.map((chunk) => stripChunk(chunk)),
      data: { kind: 'chunks', chunks: chunks.map((chunk) => ({ sourceType: chunk.sourceType, sourceId: chunk.sourceId, title: chunk.title, caseName: chunk.caseName, locator: chunk.locator, excerpt: chunk.excerpt })) },
      auditSummary: `results=${chunks.length};queryLength=${args.query.length};scope=case`
    };
  }

  private async getCaseOverview(args: ToolArgsMap['get_case_overview'], context: ToolContext): Promise<Omit<ToolCallResult, 'name' | 'durationMs'>> {
    const caseId = this.resolveScopedCaseId(args.caseId, context);
    if (!caseId) throw new ToolExecutionError('读取案件概览需要指定案件。', 'validation');
    const overview = await this.retrieval.getCaseOverview(caseId);
    if (!overview) throw new ToolExecutionError('案件不存在、已归档或已删除。', 'not_found');
    return {
      text: overview.text,
      candidates: overview.candidates,
      data: { kind: 'case_overview', overview },
      auditSummary: `chars=${overview.text.length};sources=${overview.candidates.length}`
    };
  }

  private async getMaterialContent(args: ToolArgsMap['get_material_content'], context: ToolContext): Promise<Omit<ToolCallResult, 'name' | 'durationMs'>> {
    if (context.scope === 'case') {
      if (args.caseId && context.caseId && args.caseId !== context.caseId) {
        throw new ToolExecutionError('当前案件作用域只能读取本案材料。', 'denied');
      }
      if (args.sourceType === 'client') throw new ToolExecutionError('当前案件作用域不能读取客户独立档案。', 'denied');
    }
    const targetCaseId = context.scope === 'case' ? context.caseId : args.caseId ?? null;
    const material = await this.retrieval.getMaterialContent(args.sourceType, args.sourceId, { caseId: targetCaseId, maxChars: args.maxChars, omitNotes: args.omitNotes });
    if (!material) throw new ToolExecutionError('材料不存在、已归档、已删除或不属于指定案件。', 'not_found');
    if (context.scope === 'case' && material.caseId !== context.caseId) {
      throw new ToolExecutionError('材料不属于当前案件。', 'denied');
    }
    const header = `材料类型：${args.sourceType}\n来源：${material.title}${material.caseName ? `（案件：${material.caseName}）` : ''}`;
    return {
      text: `${header}\n${material.text}`,
      candidates: material.candidates,
      data: { kind: 'material', material },
      auditSummary: `type=${args.sourceType};chars=${material.text.length};sources=${material.candidates.length}`
    };
  }

  private async listSchedule(args: ToolArgsMap['list_schedule'], context: ToolContext): Promise<Omit<ToolCallResult, 'name' | 'durationMs'>> {
    const caseId = this.resolveOptionalCaseId(args.caseId, context);
    const options: ListScheduleOptions = { caseId, limit: args.limit };
    if (args.from) options.from = args.from;
    if (args.to) options.to = args.to;
    const items = await this.retrieval.listSchedule(options);
    const lines = items.length === 0
      ? ['指定范围内没有日程、开庭或到期任务。']
      : items.map((item, index) => `${index + 1}. ${item.dateLabel} · ${item.title}${item.caseName ? `（${item.caseName}）` : ''} · ${item.detail}`);
    return {
      text: ['日程与期限：', ...lines].join('\n'),
      candidates: items.map((item) => item.candidate),
      data: { kind: 'schedule', items },
      auditSummary: `items=${items.length};scope=${caseId ? 'case' : 'workspace'}`
    };
  }

  private async listTasks(args: ToolArgsMap['list_tasks'], context: ToolContext): Promise<Omit<ToolCallResult, 'name' | 'durationMs'>> {
    const caseId = this.resolveOptionalCaseId(args.caseId, context);
    const options: { caseId?: string | null; status?: string; limit: number } = { caseId, limit: args.limit };
    if (args.status) options.status = args.status;
    const items = await this.retrieval.listTasks(options);
    const lines = items.length === 0
      ? ['没有符合条件的任务。']
      : items.map((item, index) => `${index + 1}. ${item.title} · ${item.status}${item.dueDate ? ` · 截止 ${item.dueDate}` : ''}${item.caseName ? ` · ${item.caseName}` : ''}`);
    return {
      text: ['任务列表：', ...lines].join('\n'),
      candidates: items.map((item) => item.candidate),
      data: { kind: 'tasks', items },
      auditSummary: `items=${items.length};scope=${caseId ? 'case' : 'workspace'}`
    };
  }

  private resolveScopedCaseId(requested: string | undefined, context: ToolContext): string | undefined {
    if (context.scope === 'case') {
      if (requested && context.caseId && requested !== context.caseId) {
        throw new ToolExecutionError('当前案件作用域只能访问当前案件。', 'denied');
      }
      return context.caseId ?? undefined;
    }
    if (requested) return requested;
    return context.caseId ?? undefined;
  }

  private resolveOptionalCaseId(requested: string | null | undefined, context: ToolContext): string | null {
    if (context.scope === 'case') {
      if (requested && context.caseId && requested !== context.caseId) {
        throw new ToolExecutionError('当前案件作用域只能查看本案日程与任务。', 'denied');
      }
      if (!context.caseId) throw new ToolExecutionError('当前案件作用域缺少案件。', 'validation');
      return context.caseId;
    }
    return requested ?? null;
  }

  private async audit(
    toolName: AssistantToolName,
    context: ToolContext,
    status: 'completed' | 'failed' | 'denied',
    summary: string,
    durationMs: number
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.database.transaction((tx) => {
      tx.run(
        `INSERT INTO assistant_tool_audit (id, thread_id, message_id, tool_name, tool_kind, case_id, status, summary, duration_ms, created_at)
         VALUES (?, NULL, NULL, ?, 'read', ?, ?, ?, ?, ?)`,
        [randomUUID(), toolName, context.caseId, status, summary, Math.max(0, durationMs), now]
      );
    });
  }
}

function stripChunk(chunk: {
  sourceType: AssistantSourceCandidate['sourceType'];
  sourceId: string;
  chunkIndex: number;
  title: string;
  caseId: string | null;
  caseName: string | null;
  locator: string;
  excerpt: string;
}): AssistantSourceCandidate {
  return {
    sourceType: chunk.sourceType,
    sourceId: chunk.sourceId,
    chunkIndex: chunk.chunkIndex,
    title: chunk.title,
    caseId: chunk.caseId,
    caseName: chunk.caseName,
    locator: chunk.locator,
    excerpt: chunk.excerpt
  };
}

function formatChunks(chunks: Array<{
  sourceType: string;
  title: string;
  caseName: string | null;
  locator: string;
  excerpt: string;
}>): string {
  if (chunks.length === 0) return '未在本地索引中检索到匹配片段。';
  return chunks.map((chunk, index) => [
    `${index + 1}. [${chunk.sourceType}] ${chunk.title}${chunk.caseName ? `（${chunk.caseName}）` : ''} · ${chunk.locator}`,
    chunk.excerpt
  ].join('\n')).join('\n\n');
}