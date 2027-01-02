import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ASSISTANT_DISCLAIMER,
  assistantCancelSchema,
  assistantHistorySchema,
  assistantOptionsSchema,
  assistantRequestSchema,
  assistantStartSchema,
  type AssistantEvent,
  type AssistantHistory,
  type AssistantHistoryInput,
  type AssistantMessageMode,
  type AssistantMessageView,
  type AssistantOptions,
  type AssistantPrepared,
  type AssistantRequest,
  type AssistantRequestInput,
  type AssistantSource,
  type AssistantSourceCandidate,
  type AssistantStartInput,
  type AssistantStartPayload,
  type AssistantStartResult,
  type CitationValidationResult
} from '../../shared/assistant';
import {
  ASSISTANT_RULES_METADATA_KEY,
  BUILTIN_ASSISTANT_RULES,
  assistantRulesSaveSchema,
  type AssistantRulesView
} from '../../shared/assistant-rules';
import { DEEPSEEK_MODEL_OPTIONS, providerConnectionLabel, type AiErrorCategory, type AiImageInput, type AiModelOption, type AiProviderId } from '../../shared/ai';
import { SEARCH_SOURCE_TYPES, type SearchIndexSummary } from '../../shared/search';
import { AiClient } from '../ai/ai-client';
import { AiRequestError } from '../ai/ai-errors';
import type { DatabaseService, SqlParameter } from '../database/database-connection';
import type { ApplicationLogger } from '../logging/logger';
import { CitationValidator } from './citation-validator';
import { validateRequestImages } from './image-input-validator';
import type { RetrievalService } from './retrieval-service';
import type { SearchIndexService } from './search-index-service';
import { ToolExecutionError, type ToolCallResult, type ToolContext, type ToolRegistry } from './tool-registry';

type Row = Record<string, SqlParameter>;

interface AssistantConfigLike {
  getPublicConfig(): Promise<{
    configured: boolean;
    provider: AiProviderId;
    displayName: string;
    baseUrl: string;
    model: string;
    models: ReadonlyArray<AiModelOption>;
  }>;
  getRequestConfig(): Promise<{ provider: AiProviderId; displayName: string; baseUrl: string; model: string; apiKey: string }>;
}

interface StreamClientLike {
  streamChat(options: {
    provider?: AiProviderId;
    baseUrl: string;
    apiKey: string;
    model: string;
    messages: Array<{ role: 'system' | 'user'; content: string }>;
    images?: AiImageInput[];
    maxTokens: number;
    signal?: AbortSignal;
    timeoutMs?: number;
    onDelta: (text: string) => void;
  }): Promise<{ content: string }>;
}

interface ActiveRequest {
  controller: AbortController;
  threadId: string;
  assistantMessageId: string;
}

interface SourcesAssignment {
  sources: AssistantSource[];
  numberByKey: Map<string, number>;
}

interface StoredCitations {
  mode: AssistantMessageMode;
  sources: AssistantSource[];
  citedNumbers: number[];
  invalidNumbers: number[];
  unverifiedCount: number;
  /** 用户消息只记录本次附带图片张数；不保存图片内容、缩略图或文件名。 */
  imageCount: number;
}

const storedSourceSchema = z.object({
  number: z.number().int().positive(),
  key: z.string().min(1),
  sourceType: z.enum(SEARCH_SOURCE_TYPES),
  sourceId: z.string().min(1),
  chunkIndex: z.number().int().nonnegative(),
  title: z.string(),
  caseId: z.string().nullable(),
  caseName: z.string().nullable(),
  locator: z.string(),
  excerpt: z.string()
});
const storedCitationsSchema = z.object({
  mode: z.enum(['local', 'deepseek']).optional().default('deepseek'),
  sources: z.array(storedSourceSchema).optional().default([]),
  citedNumbers: z.array(z.number().int()).optional().default([]),
  invalidNumbers: z.array(z.number().int()).optional().default([]),
  unverifiedCount: z.number().int().optional().default(0),
  imageCount: z.number().int().min(0).max(6).optional().default(0)
});


const MAX_SOURCES = 32;
const MAX_SOURCE_CHARS = 56_000;
const MAX_SOURCE_EXCERPT_CHARS = 1600;

export class AssistantOrchestrator {
  private readonly validator = new CitationValidator();
  private readonly activeRequests = new Map<string, ActiveRequest>();
  private readonly startTasks = new Map<string, Promise<AssistantStartResult>>();

  public constructor(
    private readonly database: DatabaseService,
    private readonly searchIndex: SearchIndexService,
    private readonly retrieval: RetrievalService,
    private readonly tools: ToolRegistry,
    private readonly config: AssistantConfigLike,
    private readonly logger?: ApplicationLogger,
    private readonly client: StreamClientLike = new AiClient(),
    private readonly clock: () => Date = () => new Date()
  ) {}

  public async getOptions(raw: unknown): Promise<AssistantOptions> {
    const input = assistantOptionsSchema.parse(raw);
    const config = await this.config.getPublicConfig();
    const caseId = input.caseId ?? null;
    let caseName: string | null = null;
    let documents: AssistantOptions['documents'] = [];
    let evidence: AssistantOptions['evidence'] = [];
    if (caseId) {
      const info = await this.database.read((tx) => {
        const caseRow = tx.select<{ case_name: string }>(
          'SELECT case_name FROM cases WHERE id = ? AND deleted_at IS NULL AND archived_at IS NULL',
          [caseId]
        )[0];
        if (!caseRow) return { caseName: null, documents: [], evidence: [] };
        const docs = tx.select<Row>(
          `SELECT id, title, document_type, original_file_name, file_size FROM documents
           WHERE case_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND COALESCE(status,'') <> '已归档'
           ORDER BY updated_at DESC, id ASC LIMIT 100`,
          [caseId]
        ).map((row) => {
          const title = text(row.title) || '未命名文书';
          const fileName = text(row.original_file_name);
          const readable = /\.txt$/i.test(fileName) && Number(row.file_size ?? 0) <= 2 * 1024 * 1024;
          return {
            id: text(row.id),
            title,
            documentType: text(row.document_type) || '文书',
            readable,
            reason: readable ? undefined : '仅支持抽取 .txt 正文；其他格式只发送文书元数据。'
          };
        });
        const items = tx.select<Row>(
          `SELECT id, title, evidence_type FROM evidence
           WHERE case_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND COALESCE(status,'') <> '已归档'
           ORDER BY updated_at DESC, id ASC LIMIT 100`,
          [caseId]
        ).map((row) => ({
          id: text(row.id),
          title: text(row.title) || '未命名证据',
          evidenceType: text(row.evidence_type) || '证据'
        }));
        return { caseName: text(caseRow.case_name) || '未命名案件', documents: docs, evidence: items };
      });
      caseName = info.caseName;
      documents = info.documents;
      evidence = info.evidence;
    }
    const providerLabel = providerConnectionLabel(config.provider, config.baseUrl);
    return {
      configured: config.configured,
      provider: config.provider,
      providerLabel,
      baseUrl: config.baseUrl,
      defaultModel: config.model,
      models: config.models.length > 0 ? config.models : DEEPSEEK_MODEL_OPTIONS,
      caseId,
      caseName,
      documents,
      evidence,
      disclaimer: ASSISTANT_DISCLAIMER
    };
  }

  public async prepare(raw: AssistantRequestInput | unknown): Promise<AssistantPrepared> {
    const request = assistantRequestSchema.parse(raw);
    const prepared = await this.buildPrepared(request);
    await this.logger?.write(
      'info',
      'assistant_prepared',
      `${prepared.mode};scope=${request.scope};sources=${prepared.sources.length}`
    );
    return prepared;
  }

  public async getRules(): Promise<AssistantRulesView> {
    const custom = await this.readCustomRules();
    return {
      builtin: BUILTIN_ASSISTANT_RULES,
      content: custom?.content ?? BUILTIN_ASSISTANT_RULES,
      customized: Boolean(custom),
      updatedAt: custom?.updatedAt ?? null
    };
  }

  public async saveRules(raw: unknown): Promise<AssistantRulesView> {
    const { content } = assistantRulesSaveSchema.parse(raw);
    if (content === BUILTIN_ASSISTANT_RULES.trim()) return this.resetRules();
    const now = this.clock().toISOString();
    await this.database.transaction((tx) => {
      tx.run(
        `INSERT INTO app_metadata (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [ASSISTANT_RULES_METADATA_KEY, content, now]
      );
    });
    await this.logger?.write('info', 'assistant_rules_saved', `chars=${content.length}`);
    return this.getRules();
  }

  public async resetRules(): Promise<AssistantRulesView> {
    await this.database.transaction((tx) => {
      tx.run('DELETE FROM app_metadata WHERE key = ?', [ASSISTANT_RULES_METADATA_KEY]);
    });
    await this.logger?.write('info', 'assistant_rules_reset', 'builtin');
    return this.getRules();
  }

  private async readCustomRules(): Promise<{ content: string; updatedAt: string } | null> {
    const row = await this.database.read((tx) => tx.select<{ value: string; updated_at: string }>(
      'SELECT value, updated_at FROM app_metadata WHERE key = ?',
      [ASSISTANT_RULES_METADATA_KEY]
    )[0]);
    if (!row || typeof row.value !== 'string' || !row.value.trim()) return null;
    return { content: row.value, updatedAt: typeof row.updated_at === 'string' ? row.updated_at : this.clock().toISOString() };
  }

  public send(raw: AssistantStartInput | unknown, emit?: (event: AssistantEvent) => void): Promise<AssistantStartResult> {
    const payload = assistantStartSchema.parse(raw);
    const existing = this.startTasks.get(payload.requestId);
    if (existing) return existing;
    const task = this.sendInternal(payload, emit).finally(() => {
      if (this.startTasks.get(payload.requestId) === task) this.startTasks.delete(payload.requestId);
    });
    this.startTasks.set(payload.requestId, task);
    return task;
  }

  public async cancel(raw: unknown): Promise<void> {
    const input = assistantCancelSchema.parse(raw);
    const active = this.activeRequests.get(input.requestId);
    if (!active) return;
    active.controller.abort();
  }

  public async getHistory(raw: AssistantHistoryInput | unknown): Promise<AssistantHistory> {
    const input = assistantHistorySchema.parse(raw);
    const scopeKey = input.scope === 'case' ? input.caseId ?? null : null;
    return this.database.read((tx) => {
      const thread = tx.select<{ id: string }>(
        'SELECT id FROM assistant_threads WHERE deleted_at IS NULL AND scope_case_id IS ? ORDER BY updated_at DESC, created_at DESC, id DESC LIMIT 1',
        [scopeKey]
      )[0];
      if (!thread) return { threadId: null, messages: [] };
      const rows = tx.select<Row>(
        `SELECT id, thread_id, role, content, status, citations_json, created_at
         FROM assistant_messages WHERE thread_id = ? AND role IN ('user','assistant')
         ORDER BY created_at ASC, rowid ASC`,
        [thread.id]
      );
      const messages = rows.map((row) => this.viewFromRow(row));
      return { threadId: thread.id, messages };
    });
  }

  public async rebuildIndex(): Promise<SearchIndexSummary> {
    const summary = await this.searchIndex.rebuildAll();
    await this.logger?.write('info', 'assistant_index_rebuilt', `chunks=${summary.chunkCount};failed=${summary.failed}`);
    return summary;
  }

  private async sendInternal(payload: AssistantStartPayload, emit?: (event: AssistantEvent) => void): Promise<AssistantStartResult> {
    if (this.activeRequests.has(payload.requestId)) return { kind: 'started', requestId: payload.requestId };
    const request = toRequest(payload);
    const prepared = await this.buildPrepared(request);
    if (prepared.mode === 'local') {
      const message = await this.persistLocalExchange(request, prepared);
      await this.logger?.write(
        'info',
        'assistant_local_completed',
        `${payload.requestId};sources=${prepared.sources.length};chars=${message.content.length}`
      );
      return { kind: 'completed', requestId: payload.requestId, message };
    }
    let apiKey = '';
    let baseUrl = '';
    let provider: AiProviderId = 'deepseek';
    let providerLabel = 'AI 服务';
    try {
      const requestConfig = await this.config.getRequestConfig();
      apiKey = requestConfig.apiKey;
      baseUrl = requestConfig.baseUrl;
      provider = requestConfig.provider;
      providerLabel = requestConfig.displayName;
    } catch (error) {
      const message = error instanceof AiRequestError ? error.message : '读取已保存的 API Key 失败，请到设置页重新保存。';
      return { kind: 'error', category: 'config', message };
    }
    if (!prepared.configured || !prepared.systemPrompt || !prepared.userPrompt) {
      return { kind: 'error', category: 'config', message: `尚未配置 ${providerLabel} API Key，请先到设置页填写并保存。` };
    }
    const exchange = await this.createExchange(request, prepared);
    const controller = new AbortController();
    this.activeRequests.set(payload.requestId, {
      controller,
      threadId: exchange.threadId,
      assistantMessageId: exchange.assistantMessageId
    });
    await this.logger?.write(
      'info',
      'assistant_request_started',
      `${payload.requestId};model=${prepared.model};sources=${prepared.sources.length};scope=${request.scope}`
    );
    void Promise.resolve().then(() => this.runStream({
      requestId: payload.requestId,
      request,
      prepared,
      provider,
      providerLabel,
      baseUrl,
      apiKey,
      controller,
      threadId: exchange.threadId,
      assistantMessageId: exchange.assistantMessageId,
      emit
    }));
    return { kind: 'started', requestId: payload.requestId };
  }

  private async runStream(params: {
    requestId: string;
    request: AssistantRequest;
    prepared: AssistantPrepared;
    provider: AiProviderId;
    providerLabel: string;
    baseUrl: string;
    apiKey: string;
    controller: AbortController;
    threadId: string;
    assistantMessageId: string;
    emit?: (event: AssistantEvent) => void;
  }): Promise<void> {
    const { requestId, request, prepared, provider, providerLabel, baseUrl, apiKey, controller, threadId, assistantMessageId, emit } = params;
    const systemPrompt = prepared.systemPrompt;
    const userPrompt = prepared.userPrompt;
    let accumulated = '';
    const emitSafe = (event: AssistantEvent) => {
      try { emit?.(event); } catch { /* 渲染进程关闭时忽略事件发送失败。 */ }
    };
    if (!systemPrompt || !userPrompt) return;
    try {
      emitSafe({ requestId, type: 'status', stage: 'connecting', message: `正在连接 ${providerLabel}…` });
      const result = await this.client.streamChat({
        provider,
        baseUrl,
        apiKey,
        model: prepared.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        images: request.images,
        maxTokens: 1800,
        signal: controller.signal,
        timeoutMs: 180_000,
        onDelta: (delta) => {
          accumulated += delta;
          emitSafe({ requestId, type: 'delta', text: delta });
        }
      });
      if (result.content.length > accumulated.length) accumulated = result.content;
      const validation = this.validator.validate(accumulated, prepared.sources);
      const message = await this.completeAssistantMessage(threadId, assistantMessageId, 'complete', validation.sanitizedText, prepared.sources, validation);
      await this.logger?.write(
        'info',
        'assistant_completed',
        `${requestId};chars=${validation.sanitizedText.length};citations=${validation.citedNumbers.length};invalid=${validation.invalidNumbers.length}`
      );
      emitSafe({ requestId, type: 'complete', message });
    } catch (error) {
      const validation = this.validator.validate(accumulated, prepared.sources);
      const cancelled = controller.signal.aborted || (error instanceof AiRequestError && error.category === 'cancelled');
      try {
        if (cancelled) {
          const message = await this.completeAssistantMessage(threadId, assistantMessageId, 'stopped', validation.sanitizedText, prepared.sources, validation);
          await this.logger?.write('info', 'assistant_cancelled', `${requestId};chars=${validation.sanitizedText.length}`);
          emitSafe({ requestId, type: 'cancelled', message });
        } else {
          const category: AiErrorCategory = error instanceof AiRequestError ? error.category : 'network';
          const messageText = error instanceof AiRequestError ? error.message : 'AI 小助理调用失败，请稍后重试。';
          if (validation.sanitizedText.trim()) {
            await this.completeAssistantMessage(threadId, assistantMessageId, 'error', validation.sanitizedText, prepared.sources, validation);
          } else {
            await this.deleteAssistantMessage(threadId, assistantMessageId);
          }
          await this.logger?.write('warn', 'assistant_failed', `${requestId};category=${category};scope=${request.scope}`);
          emitSafe({ requestId, type: 'error', category, message: messageText });
        }
      } catch (persistError) {
        emitSafe({
          requestId,
          type: 'error',
          category: 'response',
          message: persistError instanceof Error ? '保存生成结果失败，请复制当前内容并重试。' : '生成结果处理失败，请稍后重试。'
        });
        await this.logger?.write('error', 'assistant_persist_failed', `${requestId};category=${errorCategory(persistError)}`);
      }
    } finally {
      this.activeRequests.delete(requestId);
    }
  }

  private async buildPrepared(request: AssistantRequest): Promise<AssistantPrepared> {
    const config = await this.config.getPublicConfig();
    const now = this.clock();
    const context = await this.validateRequestContext(request);
    const explicitSelection = request.selectedDocumentIds.length > 0 || request.selectedEvidenceIds.length > 0;
    // 带图片时视为生成请求，不落入纯本地日程/待办查询快捷路径。
    const localOnly = request.images.length === 0 && !explicitSelection && isLocalLookupQuery(request.query);
    if (!localOnly && config.models.length > 0 && !config.models.some((item) => item.value === request.model)) {
      throw new ToolExecutionError(`所选模型不属于当前生效的 ${config.displayName}，请重新打开 AI 小助理。`, 'validation');
    }
    // 网络调用前的强制校验：模型能力、数量、单张与总大小、真实类型（拒绝 SVG 与伪造 MIME）。
    validateRequestImages(config.provider, request.model, request.images);
    let mode: 'local' | 'deepseek' = localOnly ? 'local' : 'deepseek';
    const toolResults: ToolCallResult[] = [];
    let localAnswer: string | null = null;
    const explicitMaterial = explicitSelection && !localOnly;

    if (localOnly) {
      const caseId = request.scope === 'case' ? request.caseId ?? null : null;
      const toolContext: ToolContext = { scope: request.scope, caseId };
      const wantsTasks = /(待办|任务)/.test(request.query);
      const wantsSchedule = /(日程|安排|日历|会议|开庭|截止|到期|时间线|提醒)/.test(request.query);
      if (wantsSchedule) {
        const range = computeScheduleRange(request.query, now);
        toolResults.push(await this.tools.call('list_schedule', { ...range, caseId, limit: 12 }, toolContext));
      }
      if (wantsTasks || !wantsSchedule) {
        toolResults.push(await this.tools.call('list_tasks', { caseId, limit: 12 }, toolContext));
      }
    } else if (explicitMaterial) {
      const caseId = request.caseId;
      if (!caseId) throw new ToolExecutionError('指定材料时需要先选择所属案件。', 'validation');
      const toolContext: ToolContext = { scope: 'case', caseId };
      for (const documentId of unique(request.selectedDocumentIds)) {
        toolResults.push(await this.tools.call('get_material_content', { sourceType: 'document', sourceId: documentId, caseId, maxChars: 4000, omitNotes: true }, toolContext));
      }
      for (const evidenceId of unique(request.selectedEvidenceIds)) {
        toolResults.push(await this.tools.call('get_material_content', { sourceType: 'evidence', sourceId: evidenceId, caseId, maxChars: 4000, omitNotes: true }, toolContext));
      }
    } else if (request.scope === 'case') {
      const caseId = request.caseId;
      if (!caseId) throw new ToolExecutionError('当前案件作用域需要指定案件。', 'validation');
      const toolContext: ToolContext = { scope: 'case', caseId };
      toolResults.push(await this.tools.call('search_case_files', { caseId, query: request.query, limit: 6 }, toolContext));
      toolResults.push(await this.tools.call('get_case_overview', { caseId }, toolContext));
      if (/(任务|待办)/.test(request.query)) {
        toolResults.push(await this.tools.call('list_tasks', { caseId, limit: 10 }, toolContext));
      }
      if (/(日程|安排|开庭|日历|截止|到期)/.test(request.query)) {
        toolResults.push(await this.tools.call('list_schedule', { caseId, limit: 10 }, toolContext));
      }
    } else {
      const toolContext: ToolContext = { scope: 'workspace', caseId: null };
      toolResults.push(await this.tools.call('search_workspace', { query: request.query, limit: 8 }, toolContext));
      if (/(任务|待办)/.test(request.query)) {
        toolResults.push(await this.tools.call('list_tasks', { caseId: null, limit: 10 }, toolContext));
      }
      if (/(日程|安排|开庭|日历|截止|到期)/.test(request.query)) {
        toolResults.push(await this.tools.call('list_schedule', { limit: 10 }, toolContext));
      }
    }

    const candidates = toolResults.flatMap((result) => result.candidates);
    const assignment = assignSources(candidates);

    if (localOnly) {
      localAnswer = buildLocalAnswer(toolResults, assignment);
      const validation = this.validator.validate(localAnswer, assignment.sources);
      localAnswer = validation.sanitizedText;
      return {
        mode,
        configured: config.configured,
        systemPrompt: null,
        userPrompt: null,
        localAnswer,
        sources: assignment.sources,
        model: request.model,
        disclaimer: ASSISTANT_DISCLAIMER
      };
    }

    mode = 'deepseek';
    const scopeLabel = explicitMaterial
      ? `已明确勾选的当前案件材料${context.caseName ? `（${context.caseName}）` : ''}`
      : request.scope === 'case'
        ? `当前案件${context.caseName ? `：${context.caseName}` : ''}`
        : '全工作台（跨案件检索）';
    const systemPrompt = (await this.readCustomRules())?.content ?? BUILTIN_ASSISTANT_RULES;
    const userPrompt = buildUserPrompt(request.query, scopeLabel, assignment.sources);
    return {
      mode,
      configured: config.configured,
      systemPrompt,
      userPrompt,
      localAnswer: null,
      sources: assignment.sources,
      model: request.model,
      disclaimer: ASSISTANT_DISCLAIMER
    };
  }

  private async validateRequestContext(request: AssistantRequest): Promise<{ caseName: string | null }> {
    const needCase = request.scope === 'case' || request.selectedDocumentIds.length > 0 || request.selectedEvidenceIds.length > 0;
    if (!needCase) return { caseName: null };
    const caseId = request.caseId;
    if (!caseId) throw new ToolExecutionError('需要先选择案件。', 'validation');
    const caseRow = await this.database.read((tx) => tx.select<{ case_name: string }>(
      'SELECT case_name FROM cases WHERE id = ? AND deleted_at IS NULL AND archived_at IS NULL LIMIT 1',
      [caseId]
    )[0]);
    if (!caseRow) throw new ToolExecutionError('当前案件不存在、已归档或已删除。', 'not_found');
    const documentIds = unique(request.selectedDocumentIds);
    const evidenceIds = unique(request.selectedEvidenceIds);
    if (documentIds.length > 0 || evidenceIds.length > 0) {
      const check = await this.database.read((tx) => {
        const docs = documentIds.filter((id) => tx.select<{ id: string }>(
          "SELECT id FROM documents WHERE id = ? AND case_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND COALESCE(status,'') <> '已归档'",
          [id, caseId]
        ).length > 0);
        const evidence = evidenceIds.filter((id) => tx.select<{ id: string }>(
          "SELECT id FROM evidence WHERE id = ? AND case_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND COALESCE(status,'') <> '已归档'",
          [id, caseId]
        ).length > 0);
        return { docs, evidence };
      });
      if (check.docs.length !== documentIds.length) {
        throw new ToolExecutionError('选中的文书不存在、已归档或不属于当前案件，请重新勾选。', 'validation');
      }
      if (check.evidence.length !== evidenceIds.length) {
        throw new ToolExecutionError('选中的证据不存在、已归档或不属于当前案件，请重新勾选。', 'validation');
      }
    }
    return { caseName: text(caseRow.case_name) || null };
  }

  private async persistLocalExchange(request: AssistantRequest, prepared: AssistantPrepared): Promise<AssistantMessageView> {
    const validation = this.validator.validate(prepared.localAnswer ?? '', prepared.sources);
    const citations: StoredCitations = {
      mode: 'local',
      sources: prepared.sources,
      citedNumbers: validation.citedNumbers,
      invalidNumbers: validation.invalidNumbers,
      unverifiedCount: validation.unverifiedCount,
      imageCount: request.images.length
    };
    const exchange = await this.createExchange(request, prepared, {
      content: validation.sanitizedText,
      status: 'complete',
      citationsJson: JSON.stringify(citations)
    });
    return {
      id: exchange.assistantMessageId,
      threadId: exchange.threadId,
      role: 'assistant',
      content: validation.sanitizedText,
      status: 'complete',
      mode: 'local',
      sources: prepared.sources,
      citedNumbers: validation.citedNumbers,
      invalidNumbers: validation.invalidNumbers,
      unverifiedCount: validation.unverifiedCount,
      createdAt: exchange.createdAt
    };
  }

  private async createExchange(
    request: AssistantRequest,
    prepared: AssistantPrepared,
    assistantInitial?: { content: string; status: 'complete' | 'streaming'; citationsJson: string }
  ): Promise<{ threadId: string; assistantMessageId: string; createdAt: string }> {
    const now = this.clock().toISOString();
    const scopeKey = request.scope === 'case' ? request.caseId ?? null : null;
    const title = request.query.replace(/\s+/g, ' ').slice(0, 60);
    const userId = randomUUID();
    const assistantId = randomUUID();
    const initialCitations = assistantInitial?.citationsJson ?? JSON.stringify({
      mode: prepared.mode,
      sources: prepared.sources,
      citedNumbers: [],
      invalidNumbers: [],
      unverifiedCount: 0,
      imageCount: 0
    } satisfies StoredCitations);
    const userCitations = request.images.length > 0 ? JSON.stringify({
      mode: 'deepseek',
      sources: [],
      citedNumbers: [],
      invalidNumbers: [],
      unverifiedCount: 0,
      imageCount: request.images.length
    } satisfies StoredCitations) : null;
    return this.database.transaction((tx) => {
      const existing = tx.select<{ id: string }>(
        'SELECT id FROM assistant_threads WHERE deleted_at IS NULL AND scope_case_id IS ? ORDER BY updated_at DESC, created_at DESC, id DESC LIMIT 1',
        [scopeKey]
      )[0];
      let threadId = existing?.id;
      if (threadId) {
        tx.run('UPDATE assistant_threads SET updated_at = ? WHERE id = ?', [now, threadId]);
      } else {
        threadId = randomUUID();
        tx.run(
          'INSERT INTO assistant_threads (id, scope_case_id, title, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)',
          [threadId, scopeKey, title, now, now]
        );
      }
      tx.run(
        "INSERT INTO assistant_messages (id, thread_id, role, content, status, citations_json, created_at, updated_at) VALUES (?, ?, 'user', ?, 'complete', ?, ?, ?)",
        [userId, threadId, request.query, userCitations, now, now]
      );
      tx.run(
        'INSERT INTO assistant_messages (id, thread_id, role, content, status, citations_json, created_at, updated_at) VALUES (?, ?, \'assistant\', ?, ?, ?, ?, ?)',
        [assistantId, threadId, assistantInitial?.content ?? '', assistantInitial?.status ?? 'streaming', initialCitations, now, now]
      );
      return { threadId, assistantMessageId: assistantId, createdAt: now };
    });
  }

  private async completeAssistantMessage(
    threadId: string,
    messageId: string,
    status: 'complete' | 'stopped' | 'error',
    content: string,
    sources: AssistantSource[],
    validation: CitationValidationResult
  ): Promise<AssistantMessageView> {
    const now = this.clock().toISOString();
    const citations: StoredCitations = {
      mode: 'deepseek',
      sources,
      citedNumbers: validation.citedNumbers,
      invalidNumbers: validation.invalidNumbers,
      unverifiedCount: validation.unverifiedCount,
      imageCount: 0
    };
    await this.database.transaction((tx) => {
      tx.run(
        'UPDATE assistant_messages SET content = ?, status = ?, citations_json = ?, updated_at = ? WHERE id = ?',
        [content, status, JSON.stringify(citations), now, messageId]
      );
      tx.run('UPDATE assistant_threads SET updated_at = ? WHERE id = ?', [now, threadId]);
    });
    return {
      id: messageId,
      threadId,
      role: 'assistant',
      content,
      status,
      mode: 'deepseek',
      sources,
      citedNumbers: validation.citedNumbers,
      invalidNumbers: validation.invalidNumbers,
      unverifiedCount: validation.unverifiedCount,
      createdAt: now
    };
  }

  private async deleteAssistantMessage(threadId: string, messageId: string): Promise<void> {
    const now = this.clock().toISOString();
    await this.database.transaction((tx) => {
      tx.run('DELETE FROM assistant_messages WHERE id = ?', [messageId]);
      tx.run('UPDATE assistant_threads SET updated_at = ? WHERE id = ?', [now, threadId]);
    });
  }

  private viewFromRow(row: Row): AssistantMessageView {
    const role = text(row.role) === 'user' ? 'user' : 'assistant';
    const stored = parseStoredCitations(textOrNull(row.citations_json));
    const rawStatus = text(row.status);
    const status: AssistantMessageView['status'] = role === 'user'
      ? 'complete'
      : rawStatus === 'complete'
        ? 'complete'
        : rawStatus === 'error'
          ? 'error'
          : rawStatus === 'stopped' || rawStatus === 'streaming' || rawStatus === 'pending'
            ? 'stopped'
            : 'stopped';
    return {
      id: text(row.id),
      threadId: text(row.thread_id),
      role,
      content: text(row.content),
      status,
      mode: role === 'user' ? 'deepseek' : stored.mode,
      sources: role === 'user' ? [] : stored.sources,
      citedNumbers: role === 'user' ? [] : stored.citedNumbers,
      invalidNumbers: role === 'user' ? [] : stored.invalidNumbers,
      unverifiedCount: role === 'user' ? 0 : stored.unverifiedCount,
      ...(role === 'user' && stored.imageCount > 0 ? { imageCount: stored.imageCount } : {}),
      createdAt: text(row.created_at)
    };
  }
}

function toRequest(payload: AssistantStartPayload): AssistantRequest {
  return {
    scope: payload.scope,
    caseId: payload.caseId ?? null,
    query: payload.query,
    model: payload.model,
    selectedDocumentIds: payload.selectedDocumentIds,
    selectedEvidenceIds: payload.selectedEvidenceIds,
    images: payload.images
  };
}

function isLocalLookupQuery(query: string): boolean {
  const hasLocalIntent = /(日程|安排|日历|会议|开庭|截止|到期|待办|任务|时间线|提醒)/.test(query);
  const needsGeneration = /(起草|撰写|写一?[份段个]?|润色|改写|总结|概括|摘要|分析|风险|比对|比较|区别|关联|证据|材料|合同|文书|法条|法律|建议|怎么|如何|为什么|生成|拆解|规划|方案|邮件|函|意见)/.test(query);
  return hasLocalIntent && !needsGeneration;
}

function computeScheduleRange(query: string, now: Date): { from: string; to: string } {
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
  if (/(今天|今日)/.test(query)) return { from: startToday.toISOString(), to: endOfDay(startToday).toISOString() };
  if (/明天/.test(query)) {
    const tomorrow = new Date(startToday.getFullYear(), startToday.getMonth(), startToday.getDate() + 1);
    return { from: tomorrow.toISOString(), to: endOfDay(tomorrow).toISOString() };
  }
  if (/(本周|这周|本星期)/.test(query)) {
    const weekday = startToday.getDay() === 0 ? 7 : startToday.getDay();
    const monday = new Date(startToday.getFullYear(), startToday.getMonth(), startToday.getDate() - weekday + 1);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    return { from: monday.toISOString(), to: endOfDay(sunday).toISOString() };
  }
  if (/下周/.test(query)) {
    const weekday = startToday.getDay() === 0 ? 7 : startToday.getDay();
    const nextMonday = new Date(startToday.getFullYear(), startToday.getMonth(), startToday.getDate() - weekday + 8);
    const nextSunday = new Date(nextMonday.getFullYear(), nextMonday.getMonth(), nextMonday.getDate() + 6);
    return { from: nextMonday.toISOString(), to: endOfDay(nextSunday).toISOString() };
  }
  if (/(本月|这个月)/.test(query)) {
    const monthStart = new Date(startToday.getFullYear(), startToday.getMonth(), 1);
    const monthEnd = new Date(startToday.getFullYear(), startToday.getMonth() + 1, 0);
    return { from: monthStart.toISOString(), to: endOfDay(monthEnd).toISOString() };
  }
  return { from: startToday.toISOString(), to: new Date(startToday.getTime() + 30 * 86_400_000 - 1).toISOString() };
}

function candidateKey(candidate: AssistantSourceCandidate): string {
  return `${candidate.sourceType}:${candidate.sourceId}:${candidate.chunkIndex}`;
}

function assignSources(candidates: AssistantSourceCandidate[]): SourcesAssignment {
  const sources: AssistantSource[] = [];
  const numberByKey = new Map<string, number>();
  const seen = new Set<string>();
  let budget = 0;
  for (const candidate of candidates) {
    const key = candidateKey(candidate);
    if (seen.has(key)) continue;
    const excerpt = candidate.excerpt.trim().slice(0, MAX_SOURCE_EXCERPT_CHARS);
    if (!excerpt) continue;
    if (sources.length >= MAX_SOURCES) break;
    if (sources.length > 0 && budget + excerpt.length > MAX_SOURCE_CHARS) break;
    seen.add(key);
    const number = sources.length + 1;
    sources.push({ ...candidate, excerpt, number, key });
    numberByKey.set(key, number);
    budget += excerpt.length;
  }
  return { sources, numberByKey };
}

function buildLocalAnswer(results: ToolCallResult[], assignment: SourcesAssignment): string {
  const lines: string[] = ['【本地查询结果 · 未调用 AI 服务】'];
  let hasAny = false;
  for (const result of results) {
    if (result.data.kind === 'schedule') {
      if (result.data.items.length === 0) {
        lines.push('指定范围内没有日程、开庭或到期任务。');
        continue;
      }
      hasAny = true;
      lines.push('日程与期限：');
      result.data.items.forEach((item, index) => {
        const number = assignment.numberByKey.get(candidateKey(item.candidate));
        const marker = number ? ` [S${number}]` : '';
        lines.push(`${index + 1}. ${item.dateLabel} · ${item.title}${item.caseName ? `（${item.caseName}）` : ''} · ${item.detail}${marker}`);
      });
    } else if (result.data.kind === 'tasks') {
      if (result.data.items.length === 0) {
        lines.push('当前没有符合条件的待办任务。');
        continue;
      }
      hasAny = true;
      lines.push(result.data.items.length > 0 && results.some((r) => r !== result && r.data.kind === 'schedule') ? '待办任务：' : '任务列表：');
      result.data.items.forEach((item, index) => {
        const number = assignment.numberByKey.get(candidateKey(item.candidate));
        const marker = number ? ` [S${number}]` : '';
        lines.push(`${index + 1}. ${item.title} · ${item.status}${item.dueDate ? ` · 截止 ${item.dueDate}` : ''}${item.caseName ? ` · ${item.caseName}` : ''}${marker}`);
      });
    }
  }
  if (!hasAny && lines.length === 1) lines.push('当前没有检索到相关本地记录。');
  lines.push('以上为工作台本地数据的直接检索结果，未发送给 AI，请以原始记录为准。');
  return lines.join('\n');
}

function buildUserPrompt(query: string, scopeLabel: string, sources: AssistantSource[]): string {
  const parts: string[] = [
    `律师的问题：${query}`,
    `检索范围：${scopeLabel}`,
    '本次可用来源（只能引用下列编号；未列出的内容一律视为没有提供）：'
  ];
  if (sources.length === 0) {
    parts.push('（本次没有检索到可引用的本地来源。请直接说明当前信息不足，无法确认，请人工核实，不要编造事实或来源编号。）');
  } else {
    for (const source of sources) {
      parts.push([
        `【来源 S${source.number}】${sourceLabel(source)}`,
        `标题：《${source.title}》${source.caseName ? `；所属案件：${source.caseName}` : ''}；定位：${source.locator}`,
        '内容：',
        source.excerpt
      ].join('\n'));
    }
  }
  parts.push('请严格依据上述来源回答，事实句末标注 [S#]；来源冲突必须并列列出并分别注明来源；没有交代的写“当前信息不足，无法确认，请人工核实。”；不要输出未提供的编号。');
  return parts.join('\n\n');
}

function sourceLabel(source: AssistantSource): string {
  const labels: Record<string, string> = {
    case: '案件信息', client: '客户档案', document: '文书', evidence: '证据', issue: '争议焦点', task: '任务', calendar_event: '日程'
  };
  return labels[source.sourceType] ?? source.sourceType;
}

function parseStoredCitations(raw: string | null): StoredCitations {
  if (!raw) return { mode: 'deepseek', sources: [], citedNumbers: [], invalidNumbers: [], unverifiedCount: 0, imageCount: 0 };
  try {
    const parsed = storedCitationsSchema.parse(JSON.parse(raw));
    return {
      mode: parsed.mode,
      sources: parsed.sources,
      citedNumbers: parsed.citedNumbers,
      invalidNumbers: parsed.invalidNumbers,
      unverifiedCount: parsed.unverifiedCount,
      imageCount: parsed.imageCount
    };
  } catch {
    return { mode: 'deepseek', sources: [], citedNumbers: [], invalidNumbers: [], unverifiedCount: 0, imageCount: 0 };
  }
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function text(value: SqlParameter | undefined): string {
  return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
}

function textOrNull(value: SqlParameter | undefined): string | null {
  const result = text(value).trim();
  return result ? result : null;
}

function errorCategory(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}
