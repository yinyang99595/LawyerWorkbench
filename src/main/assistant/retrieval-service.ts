import type { AssistantSourceCandidate } from '../../shared/assistant';
import type { SearchSourceType } from '../../shared/search';
import type { DatabaseService, SqlParameter } from '../database/database-connection';
import type { SearchIndexService } from './search-index-service';

type Row = Record<string, SqlParameter>;

export interface RetrievedChunk extends AssistantSourceCandidate {
  chunkId: string;
  text: string;
  score: number;
  updatedAt: string;
}

export interface RetrievalSearchOptions {
  caseId?: string | null;
  limit?: number;
  sourceTypes?: readonly SearchSourceType[];
}

export interface CaseOverview {
  caseId: string;
  caseName: string;
  text: string;
  candidates: AssistantSourceCandidate[];
}

export interface MaterialContentResult {
  sourceType: SearchSourceType;
  sourceId: string;
  title: string;
  caseId: string | null;
  caseName: string | null;
  text: string;
  candidates: AssistantSourceCandidate[];
}

export interface TaskListItem {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  caseId: string | null;
  caseName: string | null;
  description: string | null;
  candidate: AssistantSourceCandidate;
}

export interface ScheduleItem {
  kind: 'event' | 'task' | 'hearing';
  id: string;
  title: string;
  at: string;
  dateLabel: string;
  detail: string;
  caseId: string | null;
  caseName: string | null;
  sourceType: SearchSourceType;
  sourceId: string;
  candidate: AssistantSourceCandidate;
}

export interface ListTasksOptions {
  caseId?: string | null;
  status?: string;
  limit?: number;
}

export interface ListScheduleOptions {
  from?: string;
  to?: string;
  caseId?: string | null;
  limit?: number;
}

interface ScoredRow extends Row {
  chunk_id: string;
  source_type: string;
  source_id: string;
  case_id: string | null;
  source_title: string;
  chunk_index: number;
  locator: string;
  text: string;
  case_name: string | null;
  source_updated_at: string;
}

interface TaskRow extends Row {
  id: string;
  case_id: string | null;
  title: string;
  status: string;
  priority: string;
  due_date: string | null;
  description: string | null;
  case_name: string | null;
}

interface EventRow extends Row {
  id: string;
  case_id: string | null;
  title: string;
  event_type: string;
  start_at: string;
  case_name: string | null;
}

interface HearingRow extends Row {
  id: string;
  case_name: string;
  hearing_date: string;
}

const CJK_STOP_CHARS = new Set(['的', '了', '和', '与', '及', '或', '在', '是', '有', '我', '你', '他', '她', '它', '们', '这', '那', '哪', '吗', '呢', '啊', '吧', '请', '帮', '把', '被', '对', '向', '将', '就', '都', '也', '还', '又', '很', '要', '会', '能', '可', '以', '为', '于', '之', '其', '中', '上', '下', '里', '个', '些', '什', '么', '怎', '样', '如', '何', '一', '不']);
const SPLIT_PATTERN = /[\s,.;:!?，。；：！？、（）()【】《》<>“”"'‘’/\\|]+/;

export function tokenizeSearchQuery(query: string): Map<string, number> {
  const terms = new Map<string, number>();
  const add = (term: string, weight: number) => {
    if (!term) return;
    terms.set(term, Math.max(terms.get(term) ?? 0, weight));
  };
  const normalized = query.toLowerCase().trim();
  if (!normalized) return terms;
  add(normalized, 4.5);
  for (const segment of normalized.split(SPLIT_PATTERN)) {
    if (!segment) continue;
    const isWord = /^[a-z0-9][a-z0-9_.-]*$/.test(segment);
    if (isWord) {
      add(segment, 2.2);
      continue;
    }
    if (segment.length >= 2) add(segment, 4);
    for (let index = 0; index < segment.length - 1; index += 1) {
      const bigram = segment.slice(index, index + 2);
      if (/^[\u4e00-\u9fff]{2}$/.test(bigram)) add(bigram, 2.4);
    }
    for (const char of segment) {
      if (/^[\u4e00-\u9fff]$/.test(char) && !CJK_STOP_CHARS.has(char)) add(char, segment.length === 1 ? 2 : 0.35);
    }
  }
  return terms;
}

export function scoreChunkForQuery(
  query: string,
  terms: Map<string, number>,
  chunk: { title: string; text: string; updatedAt: string },
  now: Date
): number {
  if (terms.size === 0) return 0;
  const title = chunk.title.toLowerCase();
  const text = chunk.text.toLowerCase();
  let score = 0;
  let matchedAny = false;
  for (const [term, weight] of terms) {
    if (text.includes(term)) {
      score += weight;
      matchedAny = true;
    }
    if (title.includes(term)) {
      // 标题命中加权：同一关键词出现在标题里时额外计 2.5 倍，帮助优先定位到目标材料。
      score += weight * 2.5;
      matchedAny = true;
    }
  }
  if (!matchedAny) return 0;
  const phrase = query.toLowerCase().trim();
  if (phrase.length >= 2) {
    if (text.includes(phrase)) score += 5;
    if (title.includes(phrase)) score += 6;
  }
  const timestamp = Date.parse(chunk.updatedAt);
  if (Number.isFinite(timestamp)) {
    const ageDays = Math.max(0, (now.getTime() - timestamp) / 86_400_000);
    // 时间加权：越近期更新的来源在同等相关性下略优先。
    score += 0.5 / (1 + ageDays / 180);
  }
  return Math.round(score * 1000) / 1000;
}

export class RetrievalService {
  public constructor(
    private readonly database: DatabaseService,
    private readonly searchIndex: SearchIndexService,
    private readonly clock: () => Date = () => new Date()
  ) {}

  public async search(query: string, options: RetrievalSearchOptions = {}): Promise<RetrievedChunk[]> {
    await this.searchIndex.flushDirty().catch(() => undefined);
    const limit = clampInt(options.limit ?? 8, 1, 30);
    const parameters: SqlParameter[] = [];
    const clauses: string[] = [];
    if (options.caseId) {
      clauses.push('c.case_id = ?');
      parameters.push(options.caseId);
    }
    if (options.sourceTypes && options.sourceTypes.length > 0) {
      clauses.push(`c.source_type IN (${options.sourceTypes.map(() => '?').join(',')})`);
      parameters.push(...options.sourceTypes);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await this.database.read((tx) => tx.select<ScoredRow>(
      `SELECT c.id AS chunk_id, c.source_type, c.source_id, c.case_id, c.source_title, c.chunk_index, c.locator,
              c.text, COALESCE(cs.case_name, '') AS case_name, COALESCE(s.source_updated_at, c.indexed_at) AS source_updated_at
       FROM search_chunks c
       LEFT JOIN cases cs ON cs.id = c.case_id
       LEFT JOIN search_index_state s ON s.source_type = c.source_type AND s.source_id = c.source_id
       ${where}
       ORDER BY source_updated_at DESC, c.chunk_index ASC
       LIMIT 1200`,
      parameters
    ));
    const trimmed = query.trim();
    if (!trimmed) {
      return rows.slice(0, limit).map((row) => this.mapChunk(row, 0));
    }
    const terms = tokenizeSearchQuery(trimmed);
    const now = this.clock();
    return rows
      .map((row) => this.mapChunk(row, scoreChunkForQuery(trimmed, terms, {
        title: text(row.source_title),
        text: text(row.text),
        updatedAt: text(row.source_updated_at)
      }, now)))
      .filter((item) => item.score > 0)
      .sort((left, right) => right.score - left.score
        || right.updatedAt.localeCompare(left.updatedAt)
        || left.chunkIndex - right.chunkIndex)
      .slice(0, limit);
  }

  public searchWorkspace(query: string, options: Omit<RetrievalSearchOptions, 'caseId'> = {}): Promise<RetrievedChunk[]> {
    return this.search(query, { ...options, caseId: null });
  }

  public searchCaseFiles(caseId: string, query = '', options: Omit<RetrievalSearchOptions, 'caseId'> = {}): Promise<RetrievedChunk[]> {
    return this.search(query, { ...options, caseId });
  }

  public async getCaseOverview(caseId: string): Promise<CaseOverview | null> {
    await this.searchIndex.flushDirty().catch(() => undefined);
    const row = await this.database.read((tx) => tx.select<Row>(
      `SELECT c.*, cl.name AS primary_client_name
       FROM cases c
       LEFT JOIN case_clients cc ON cc.case_id = c.id AND cc.is_primary = 1
       LEFT JOIN clients cl ON cl.id = cc.client_id AND cl.deleted_at IS NULL
       WHERE c.id = ? LIMIT 1`,
      [caseId]
    )[0]);
    if (!row || row.deleted_at !== null && row.deleted_at !== undefined || textOrNull(row.archived_at)) return null;
    const caseName = text(row.case_name) || '未命名案件';
    const counts = await this.database.read((tx) => ({
      documents: count(tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM documents WHERE case_id = ? AND deleted_at IS NULL AND archived_at IS NULL', [caseId])[0]),
      evidence: count(tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM evidence WHERE case_id = ? AND deleted_at IS NULL AND archived_at IS NULL', [caseId])[0]),
      issues: count(tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM issues WHERE case_id = ? AND deleted_at IS NULL AND archived_at IS NULL', [caseId])[0]),
      tasks: count(tx.select<{ total: number }>("SELECT COUNT(*) AS total FROM tasks WHERE case_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND status IN ('待处理','进行中')", [caseId])[0]),
      events: count(tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM calendar_events WHERE case_id = ? AND deleted_at IS NULL', [caseId])[0])
    }));
    const lines: string[] = [];
    const add = (label: string, value: string | null | undefined) => {
      if (value && value.trim()) lines.push(`${label}：${value.trim()}`);
    };
    add('案件名称', caseName);
    add('案号', textOrNull(row.case_number));
    add('案件类型', textOrNull(row.case_type));
    add('案件状态', textOrNull(row.status));
    add('受理法院', textOrNull(row.court));
    add('承办法官', textOrNull(row.judge));
    add('立案日期', textOrNull(row.filing_date));
    add('开庭日期', textOrNull(row.hearing_date));
    add('涉案金额', textOrNull(row.amount));
    add('委托人', textOrNull(row.primary_client_name));
    add('案件描述', textOrNull(row.description));
    add('案件备注', textOrNull(row.notes));
    lines.push(`案件材料概况：文书 ${counts.documents} 份，证据 ${counts.evidence} 项，争议焦点 ${counts.issues} 个，未完成任务 ${counts.tasks} 个，日程 ${counts.events} 条。`);
    const summaryText = lines.join('\n');
    const chunks = await this.chunksForSource('case', caseId);
    const candidates: AssistantSourceCandidate[] = chunks.length > 0
      ? chunks.slice(0, 4).map((chunk) => this.candidateFromChunk(chunk, caseName, null))
      : [{
          sourceType: 'case', sourceId: caseId, chunkIndex: 0, title: caseName, caseId,
          caseName, locator: '案件基本情况', excerpt: summaryText.slice(0, 800)
        }];
    return { caseId, caseName, text: summaryText, candidates };
  }

  public async getMaterialContent(
    sourceType: SearchSourceType,
    sourceId: string,
    options: { caseId?: string | null; maxChars?: number; omitNotes?: boolean } = {}
  ): Promise<MaterialContentResult | null> {
    await this.searchIndex.flushDirty().catch(() => undefined);
    const state = await this.database.read((tx) => tx.select<Row>(
      `SELECT s.source_title, s.case_id, COALESCE(cs.case_name, '') AS case_name
       FROM search_index_state s
       LEFT JOIN cases cs ON cs.id = s.case_id
       WHERE s.source_type = ? AND s.source_id = ? LIMIT 1`,
      [sourceType, sourceId]
    )[0]);
    if (!state) return null;
    const caseId = textOrNull(state.case_id);
    const caseName = textOrNull(state.case_name);
    if (options.caseId && caseId !== options.caseId) return null;
    const chunks = await this.chunksForSource(sourceType, sourceId);
    if (chunks.length === 0) return null;
    const maxChars = clampInt(options.maxChars ?? 6000, 200, 16000);
    const pieces: string[] = [];
    const candidates: AssistantSourceCandidate[] = [];
    let used = 0;
    for (const chunk of chunks) {
      if (used >= maxChars) break;
      const remaining = maxChars - used;
      const rawExcerpt = chunk.text.length > remaining ? chunk.text.slice(0, remaining) : chunk.text;
      // 显式勾选材料免二次确认发送时，剥离索引中的内部“备注”行，避免未授权的内部备注进入模型请求。
      const excerpt = options.omitNotes
        ? rawExcerpt.split('\n').filter((lineText) => !/^备注[：:]/.test(lineText.trim())).join('\n')
        : rawExcerpt;
      if (!excerpt.trim()) continue;
      pieces.push(excerpt);
      candidates.push(this.candidateFromChunk(chunk, caseName, excerpt));
      used += excerpt.length + 2;
    }
    return {
      sourceType,
      sourceId,
      title: text(state.source_title) || '未命名材料',
      caseId,
      caseName,
      text: pieces.join('\n\n'),
      candidates
    };
  }

  public async listTasks(options: ListTasksOptions = {}): Promise<TaskListItem[]> {
    await this.searchIndex.flushDirty().catch(() => undefined);
    const limit = clampInt(options.limit ?? 20, 1, 50);
    const parameters: SqlParameter[] = [];
    const clauses = ['t.deleted_at IS NULL', 't.archived_at IS NULL', "t.status <> '已归档'", '(t.case_id IS NULL OR (c.deleted_at IS NULL AND c.archived_at IS NULL))'];
    if (options.caseId) {
      clauses.push('t.case_id = ?');
      parameters.push(options.caseId);
    }
    if (options.status) {
      clauses.push('t.status = ?');
      parameters.push(options.status);
    } else {
      clauses.push("t.status IN ('待处理','进行中')");
    }
    parameters.push(limit);
    const rows = await this.database.read((tx) => tx.select<TaskRow>(
      `SELECT t.id, t.case_id, t.title, t.status, t.priority, t.due_date, t.description, COALESCE(c.case_name, '') AS case_name
       FROM tasks t LEFT JOIN cases c ON c.id = t.case_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY (t.due_date IS NULL) ASC, t.due_date ASC, t.updated_at DESC, t.id ASC
       LIMIT ?`,
      parameters
    ));
    const items: TaskListItem[] = [];
    for (const row of rows) {
      const id = text(row.id);
      const title = text(row.title);
      const caseId = textOrNull(row.case_id);
      const caseName = textOrNull(row.case_name);
      const dueDate = textOrNull(row.due_date);
      const fallback = [
        `任务：${title}`,
        row.status ? `状态：${text(row.status)}` : null,
        row.priority ? `优先级：${text(row.priority)}` : null,
        dueDate ? `截止日期：${dueDate}` : null,
        row.description ? `描述：${text(row.description)}` : null
      ].filter(Boolean).join('\n');
      const candidate = await this.findCandidate('task', id, title, caseId, caseName, fallback, '任务记录');
      items.push({
        id, title, status: text(row.status), priority: text(row.priority), dueDate, caseId, caseName,
        description: textOrNull(row.description), candidate
      });
    }
    return items;
  }

  public async listSchedule(options: ListScheduleOptions = {}): Promise<ScheduleItem[]> {
    await this.searchIndex.flushDirty().catch(() => undefined);
    const limit = clampInt(options.limit ?? 20, 1, 50);
    const now = this.clock();
    const defaultFrom = startOfLocalDay(now);
    const fromDate = parseDateOption(options.from) ?? defaultFrom;
    const toDate = parseDateOption(options.to) ?? new Date(fromDate.getTime() + 30 * 86_400_000 - 1);
    const fromIso = fromDate.toISOString();
    const toIso = toDate.toISOString();
    const fromDay = localDateString(fromDate);
    const toDay = localDateString(toDate);
    const items: ScheduleItem[] = [];

    const eventParameters: SqlParameter[] = [fromIso, toIso];
    let eventCaseClause = '';
    if (options.caseId) {
      eventCaseClause = ' AND e.case_id = ?';
      eventParameters.push(options.caseId);
    }
    const events = await this.database.read((tx) => tx.select<EventRow>(
      `SELECT e.id, e.case_id, e.title, e.event_type, e.start_at, COALESCE(c.case_name, '') AS case_name
       FROM calendar_events e LEFT JOIN cases c ON c.id = e.case_id
       WHERE e.deleted_at IS NULL AND e.start_at >= ? AND e.start_at <= ?
         AND (e.case_id IS NULL OR (c.deleted_at IS NULL AND c.archived_at IS NULL))${eventCaseClause}
       ORDER BY e.start_at ASC, e.id ASC LIMIT ?`,
      [...eventParameters, limit]
    ));
    for (const row of events) {
      const id = text(row.id);
      const title = text(row.title);
      const caseId = textOrNull(row.case_id);
      const caseName = textOrNull(row.case_name);
      const startAt = text(row.start_at);
      const candidate = await this.findCandidate('calendar_event', id, title, caseId, caseName, `日程：${title}\n类型：${text(row.event_type)}\n开始时间：${startAt}`, '日程记录');
      items.push({
        kind: 'event', id, title, at: startAt, dateLabel: formatDateTime(startAt, timezoneLabel(startAt)),
        detail: text(row.event_type) || '日程', caseId, caseName,
        sourceType: 'calendar_event', sourceId: id, candidate
      });
    }

    const taskParameters: SqlParameter[] = [fromDay, toDay];
    let taskCaseClause = '';
    if (options.caseId) {
      taskCaseClause = ' AND t.case_id = ?';
      taskParameters.push(options.caseId);
    }
    const tasks = await this.database.read((tx) => tx.select<TaskRow>(
      `SELECT t.id, t.case_id, t.title, t.status, t.priority, t.due_date, t.description, COALESCE(c.case_name, '') AS case_name
       FROM tasks t LEFT JOIN cases c ON c.id = t.case_id
       WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND t.status IN ('待处理','进行中')
         AND t.due_date IS NOT NULL AND t.due_date >= ? AND t.due_date <= ?
         AND (t.case_id IS NULL OR (c.deleted_at IS NULL AND c.archived_at IS NULL))${taskCaseClause}
       ORDER BY t.due_date ASC, t.id ASC LIMIT ?`,
      [...taskParameters, limit]
    ));
    for (const row of tasks) {
      const id = text(row.id);
      const title = text(row.title);
      const dueDate = text(row.due_date);
      const caseId = textOrNull(row.case_id);
      const caseName = textOrNull(row.case_name);
      const candidate = await this.findCandidate('task', id, title, caseId, caseName, `任务：${title}\n截止日期：${dueDate}\n状态：${text(row.status)}`, '任务记录');
      items.push({
        kind: 'task', id, title, at: dueDate, dateLabel: dueDate, detail: `任务截止 · ${text(row.status)}`,
        caseId, caseName, sourceType: 'task', sourceId: id, candidate
      });
    }

    const hearingParameters: SqlParameter[] = [fromDay, toDay];
    let hearingCaseClause = '';
    if (options.caseId) {
      hearingCaseClause = ' AND c.id = ?';
      hearingParameters.push(options.caseId);
    }
    const hearings = await this.database.read((tx) => tx.select<HearingRow>(
      `SELECT c.id, c.case_name, c.hearing_date FROM cases c
       WHERE c.deleted_at IS NULL AND c.archived_at IS NULL AND c.hearing_date IS NOT NULL
         AND c.hearing_date >= ? AND c.hearing_date <= ?${hearingCaseClause}
       ORDER BY c.hearing_date ASC, c.id ASC LIMIT ?`,
      [...hearingParameters, limit]
    ));
    for (const row of hearings) {
      const id = text(row.id);
      const caseName = text(row.case_name) || '未命名案件';
      const hearingDate = text(row.hearing_date);
      const candidate = await this.findCandidate('case', id, caseName, id, caseName, `案件：${caseName}\n开庭日期：${hearingDate}`, '开庭日期');
      items.push({
        kind: 'hearing', id: `hearing-${id}`, title: `开庭：${caseName}`, at: `${hearingDate}T00:00:00`,
        dateLabel: hearingDate, detail: '开庭', caseId: id, caseName,
        sourceType: 'case', sourceId: id, candidate
      });
    }
    return items
      .sort((left, right) => sortTime(left.at) - sortTime(right.at) || left.title.localeCompare(right.title))
      .slice(0, limit);
  }

  private async findCandidate(
    sourceType: SearchSourceType,
    sourceId: string,
    title: string,
    caseId: string | null,
    caseName: string | null,
    fallbackText: string,
    locator: string
  ): Promise<AssistantSourceCandidate> {
    const chunks = await this.chunksForSource(sourceType, sourceId);
    if (chunks.length > 0) return this.candidateFromChunk(chunks[0], caseName, null);
    return {
      sourceType, sourceId, chunkIndex: 0, title, caseId, caseName, locator,
      excerpt: fallbackText.slice(0, 800)
    };
  }

  private async chunksForSource(sourceType: SearchSourceType, sourceId: string): Promise<RetrievedChunk[]> {
    const rows = await this.database.read((tx) => tx.select<ScoredRow>(
      `SELECT c.id AS chunk_id, c.source_type, c.source_id, c.case_id, c.source_title, c.chunk_index, c.locator,
              c.text, COALESCE(cs.case_name, '') AS case_name, COALESCE(s.source_updated_at, c.indexed_at) AS source_updated_at
       FROM search_chunks c
       LEFT JOIN cases cs ON cs.id = c.case_id
       LEFT JOIN search_index_state s ON s.source_type = c.source_type AND s.source_id = c.source_id
       WHERE c.source_type = ? AND c.source_id = ?
       ORDER BY c.chunk_index ASC`,
      [sourceType, sourceId]
    ));
    return rows.map((row) => this.mapChunk(row, 0));
  }

  private mapChunk(row: ScoredRow, score: number): RetrievedChunk {
    const sourceType = text(row.source_type) as SearchSourceType;
    const sourceId = text(row.source_id);
    const caseId = textOrNull(row.case_id);
    const caseName = textOrNull(row.case_name);
    return {
      chunkId: text(row.chunk_id),
      sourceType,
      sourceId,
      chunkIndex: Number(row.chunk_index),
      title: text(row.source_title) || '未命名材料',
      caseId,
      caseName,
      locator: text(row.locator) || '片段',
      excerpt: text(row.text),
      text: text(row.text),
      score,
      updatedAt: text(row.source_updated_at)
    };
  }

  private candidateFromChunk(chunk: RetrievedChunk, caseNameOverride: string | null, excerptOverride: string | null): AssistantSourceCandidate {
    return {
      sourceType: chunk.sourceType,
      sourceId: chunk.sourceId,
      chunkIndex: chunk.chunkIndex,
      title: chunk.title,
      caseId: chunk.caseId,
      caseName: chunk.caseName ?? caseNameOverride,
      locator: chunk.locator,
      excerpt: excerptOverride ?? chunk.excerpt
    };
  }
}

function text(value: SqlParameter | undefined): string {
  return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
}

function textOrNull(value: SqlParameter | undefined): string | null {
  const valueText = text(value).trim();
  return valueText ? valueText : null;
}

function count(row: { total: number } | undefined): number {
  return Number(row?.total ?? 0);
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function parseDateOption(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function sortTime(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDateTime(value: string, zone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const timePart = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${datePart} ${timePart}${zone ? `（${zone}）` : ''}`;
}

function timezoneLabel(value: string): string {
  return /Z$|[+-]\d{2}:\d{2}$/.test(value) ? '' : '';
}