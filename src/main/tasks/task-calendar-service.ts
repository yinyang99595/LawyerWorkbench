import { randomUUID } from 'node:crypto';
import { DatabaseService, type DatabaseTransaction, type SqlParameter } from '../database/database-connection';
import {
  calendarEventCreateSchema,
  calendarEventIdSchema,
  calendarEventUpdateSchema,
  calendarListSchema,
  taskCreateFromDraftSchema,
  taskCreateSchema,
  taskIdSchema,
  taskListSchema,
  taskStatusSchema,
  taskUpdateSchema,
  type CalendarEventCreateInput,
  type CalendarEventRecord,
  type CalendarEventUpdateInput,
  type TaskCreateFromDraftInput,
  type TaskCreateInput,
  type TaskListRequest,
  type TaskListResult,
  type TaskRecord,
  type TaskUpdateInput
} from '../../shared/tasks';

type Row = Record<string, SqlParameter>;

export class TaskCalendarService {
  public constructor(private readonly database: DatabaseService) {}

  public async createTask(raw: TaskCreateInput): Promise<TaskRecord> {
    const input = taskCreateSchema.parse(raw);
    const id = randomUUID();
    await this.database.transaction((tx) => {
      ensureCase(tx, input.caseId);
      ensureTaskSource(tx, input);
      insertTask(tx, input, id, null, new Date().toISOString());
    });
    return this.requireTask(id);
  }

  /**
   * 在同一事务内校验来源、写入正式任务并消费草稿。
   * 任务记录保留 draft_id，重复提交同一草稿时直接返回已有任务，不会多建一条。
   */
  public async createTaskFromDraft(raw: TaskCreateFromDraftInput): Promise<TaskRecord> {
    const input = taskCreateFromDraftSchema.parse(raw);
    let taskId: string = randomUUID();
    await this.database.transaction((tx) => {
      const existing = tx.select<{ id: string }>('SELECT id FROM tasks WHERE draft_id = ? LIMIT 1', [input.draftId])[0];
      if (existing) {
        tx.run('DELETE FROM task_drafts WHERE key = ? AND id = ?', [input.draftKey, input.draftId]);
        taskId = existing.id;
        return;
      }
      const draft = tx.select<{ id: string }>('SELECT id FROM task_drafts WHERE key = ? AND id = ?', [input.draftKey, input.draftId])[0];
      if (!draft) throw new Error('草稿已失效，请重新保存后再试。');
      ensureCase(tx, input.caseId);
      ensureTaskSource(tx, input);
      insertTask(tx, input, taskId, input.draftId, new Date().toISOString());
      tx.run('DELETE FROM task_drafts WHERE key = ? AND id = ?', [input.draftKey, input.draftId]);
    });
    return this.requireTask(taskId);
  }

  public async getTask(raw: { id: string }): Promise<TaskRecord | null> {
    const { id } = taskIdSchema.parse(raw);
    return this.database.read((tx) => {
      const row = tx.select<Row>(`${taskColumns} WHERE t.id = ?`, [id])[0];
      return row ? toTask(row) : null;
    });
  }

  public async updateTask(raw: TaskUpdateInput): Promise<TaskRecord> {
    const input = taskUpdateSchema.parse(raw);
    const prior = await this.requireTask(input.id);
    if (prior.deletedAt) throw new Error('已删除任务不能直接编辑，请先恢复。');
    const now = new Date().toISOString();
    await this.database.transaction((tx) => {
      ensureCase(tx, input.caseId);
      // 来源未变化时允许来源材料后来被删除仍可编辑/流转任务；新增或改动来源时重新校验归属与状态。
      const sourceChanged = prior.caseId !== input.caseId || prior.sourceType !== input.sourceType || prior.sourceId !== input.sourceId;
      if (sourceChanged) ensureTaskSource(tx, input);
      tx.run('UPDATE tasks SET case_id=?, title=?, status=?, priority=?, due_date=?, description=?, notes=?, archived_at=?, completed_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL', [input.caseId, input.title, input.status, input.priority, input.dueDate, input.description, input.notes, input.status === '已归档' ? (prior.archivedAt ?? now) : null, input.status === '已完成' ? (prior.completedAt ?? now) : null, now, input.id]);
    });
    return this.requireTask(input.id);
  }

  public async listTasks(raw: TaskListRequest): Promise<TaskListResult> {
    const request = taskListSchema.parse(raw);
    const { where, parameters } = taskConditions(request);
    const sort = { dueDate: 't.due_date', updatedAt: 't.updated_at', createdAt: 't.created_at', priority: 't.priority', status: 't.status' }[request.sortBy];
    return this.database.read((tx) => {
      const total = Number(tx.select<{ total: number }>(`SELECT COUNT(*) AS total FROM tasks t ${where}`, parameters)[0]?.total ?? 0);
      const rows = tx.select<Row>(`${taskColumns} ${where} ORDER BY ${sort} ${request.sortDirection.toUpperCase()}, t.id DESC LIMIT ? OFFSET ?`, [...parameters, request.limit, request.offset]);
      return { items: rows.map(toTask), total };
    });
  }

  public async setTaskStatus(raw: { id: string; status: TaskRecord['status'] }): Promise<TaskRecord> {
    const { id, status } = taskStatusSchema.parse(raw);
    const prior = await this.requireTask(id);
    const now = new Date().toISOString();
    await this.database.transaction((tx) => tx.run('UPDATE tasks SET status=?, archived_at=?, completed_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL', [status, status === '已归档' ? (prior.archivedAt ?? now) : null, status === '已完成' ? (prior.completedAt ?? now) : null, now, id]));
    return this.requireTask(id);
  }

  public async archiveTask(raw: { id: string }): Promise<TaskRecord> {
    const { id } = taskIdSchema.parse(raw);
    return this.setTaskStatus({ id, status: '已归档' });
  }

  public async unarchiveTask(raw: { id: string }): Promise<TaskRecord> {
    const { id } = taskIdSchema.parse(raw);
    const task = await this.requireTask(id);
    return this.setTaskStatus({ id, status: task.completedAt ? '已完成' : '待处理' });
  }

  public async removeTask(raw: { id: string }): Promise<void> {
    const { id } = taskIdSchema.parse(raw);
    await this.database.transaction((tx) => tx.run('UPDATE tasks SET deleted_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL', [new Date().toISOString(), new Date().toISOString(), id]));
  }

  public async restoreTask(raw: { id: string }): Promise<TaskRecord> {
    const { id } = taskIdSchema.parse(raw);
    await this.database.transaction((tx) => tx.run('UPDATE tasks SET deleted_at=NULL, updated_at=? WHERE id=? AND deleted_at IS NOT NULL', [new Date().toISOString(), id]));
    return this.requireTask(id);
  }

  public async createEvent(raw: CalendarEventCreateInput): Promise<CalendarEventRecord> {
    const input = calendarEventCreateSchema.parse(raw);
    const id = randomUUID();
    const now = new Date().toISOString();
    await this.database.transaction((tx) => {
      ensureCase(tx, input.caseId);
      tx.run('INSERT INTO calendar_events (id, case_id, title, event_type, start_at, end_at, notes, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)', [id, input.caseId, input.title, input.eventType, input.startAt, input.endAt, input.notes, now, now]);
    });
    return this.requireEvent(id);
  }

  public async updateEvent(raw: CalendarEventUpdateInput): Promise<CalendarEventRecord> {
    const input = calendarEventUpdateSchema.parse(raw);
    const now = new Date().toISOString();
    await this.database.transaction((tx) => {
      ensureCase(tx, input.caseId);
      tx.run('UPDATE calendar_events SET case_id=?, title=?, event_type=?, start_at=?, end_at=?, notes=?, updated_at=? WHERE id=? AND deleted_at IS NULL', [input.caseId, input.title, input.eventType, input.startAt, input.endAt, input.notes, now, input.id]);
    });
    return this.requireEvent(input.id);
  }

  public async removeEvent(raw: { id: string }): Promise<void> {
    const { id } = calendarEventIdSchema.parse(raw);
    await this.database.transaction((tx) => tx.run('UPDATE calendar_events SET deleted_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL', [new Date().toISOString(), new Date().toISOString(), id]));
  }

  public async searchEvents(query: string): Promise<CalendarEventRecord[]> {
    return this.database.read(tx => tx.select<Row>(eventColumns +
      ' WHERE e.deleted_at IS NULL AND c.deleted_at IS NULL AND instr(lower(e.title),lower(?)) > 0 ORDER BY e.start_at DESC, e.id LIMIT 20',
    [query]).map(toCalendarEvent));
  }

  public async listCalendar(raw: { from: string; to: string }): Promise<CalendarEventRecord[]> {
    const { from, to } = calendarListSchema.parse(raw);
    // Timed events are instants. Deadlines and hearings belong to local calendar days.
    const days = [localDay(from), localDay(to)];
    return this.database.read((tx) => {
      const custom = tx.select<Row>(`${eventColumns} WHERE e.deleted_at IS NULL
        AND julianday(e.start_at) >= julianday(?) AND julianday(e.start_at) < julianday(?)`, [from, to]).map(toCalendarEvent);
      const tasks = tx.select<Row>(`SELECT t.id, t.case_id, t.title, t.due_date, c.case_name FROM tasks t
        LEFT JOIN cases c ON c.id=t.case_id WHERE t.deleted_at IS NULL AND t.status NOT IN ('已完成','已取消','已归档')
        AND t.due_date >= ? AND t.due_date < ?`, days).map(taskCalendarEvent);
      const hearings = tx.select<Row>(`SELECT id, case_name, hearing_date FROM cases WHERE deleted_at IS NULL
        AND hearing_date >= ? AND hearing_date < ?`, days).map(hearingCalendarEvent);
      return [...custom, ...tasks, ...hearings].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    });
  }

  private async requireTask(id: string): Promise<TaskRecord> {
    const task = await this.getTask({ id });
    if (!task) throw new Error('任务不存在或已被永久删除。');
    return task;
  }

  private async requireEvent(id: string): Promise<CalendarEventRecord> {
    const event = await this.database.read((tx) => {
      const row = tx.select<Row>(`${eventColumns} WHERE e.id=?`, [id])[0];
      return row ? toCalendarEvent(row) : null;
    });
    if (!event) throw new Error('日程不存在或已被永久删除。');
    return event;
  }
}

const taskColumns = 'SELECT t.id, t.case_id, t.title, t.status, t.priority, t.due_date, t.description, t.notes, t.source_type, t.source_id, t.draft_id, t.archived_at, t.completed_at, t.created_at, t.updated_at, t.deleted_at, c.case_name FROM tasks t LEFT JOIN cases c ON c.id=t.case_id';
const eventColumns = 'SELECT e.id, e.case_id, e.title, e.event_type, e.start_at, e.end_at, e.notes, e.created_at, e.updated_at, e.deleted_at, c.case_name FROM calendar_events e LEFT JOIN cases c ON c.id=e.case_id';

function ensureCase(tx: { select<T extends Record<string, SqlParameter>>(statement: string, parameters?: SqlParameter[]): T[] }, caseId: string | null): void {
  if (caseId && !tx.select<{ id: string }>('SELECT id FROM cases WHERE id=? AND deleted_at IS NULL', [caseId])[0]) throw new Error('所属案件不存在或已删除。');
}

function ensureTaskSource(tx: DatabaseTransaction, input: { caseId: string | null; sourceType: TaskRecord['sourceType']; sourceId: string | null }): void {
  if (!input.sourceType || !input.sourceId) return;
  if (!input.caseId) throw new Error('来源材料必须归属案件，请重新核对归属。');
  const table = input.sourceType === 'document' ? 'documents' : 'evidence';
  const material = tx.select<{ case_id: string; archived_at: string | null; deleted_at: string | null }>(
    `SELECT case_id, archived_at, deleted_at FROM ${table} WHERE id = ?`,
    [input.sourceId]
  )[0];
  if (!material || material.deleted_at) throw new Error('来源材料不存在或已删除，请重新核对来源。');
  if (material.archived_at) throw new Error('来源材料已归档，不能从该材料发起跟进。');
  if (material.case_id !== input.caseId) throw new Error('来源材料不属于所选案件，请重新核对归属。');
}

function insertTask(tx: DatabaseTransaction, input: TaskCreateInput, id: string, draftId: string | null, now: string): void {
  tx.run(
    'INSERT INTO tasks (id, case_id, title, status, priority, due_date, description, notes, source_type, source_id, draft_id, archived_at, completed_at, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
    [id, input.caseId, input.title, input.status, input.priority, input.dueDate, input.description, input.notes, input.sourceType, input.sourceId, draftId, input.status === '已归档' ? now : null, input.status === '已完成' ? now : null, now, now]
  );
}

function taskConditions(request: TaskListRequest): { where: string; parameters: SqlParameter[] } {
  const clauses: string[] = [];
  const parameters: SqlParameter[] = [];
  if (request.scope === 'deleted') clauses.push('t.deleted_at IS NOT NULL');
  else {
    clauses.push('t.deleted_at IS NULL');
    if (request.scope === 'active') clauses.push('t.archived_at IS NULL');
    if (request.scope === 'archived') clauses.push('t.archived_at IS NOT NULL');
  }
  if (request.caseId) { clauses.push('t.case_id=?'); parameters.push(request.caseId); }
  if (request.status) { clauses.push('t.status=?'); parameters.push(request.status); }
  if (request.query) { clauses.push("t.title LIKE ? ESCAPE '\\'"); parameters.push(`%${request.query.replace(/([%_\\])/g, '\\$1')}%`); }
  return { where: `WHERE ${clauses.join(' AND ')}`, parameters };
}

function toTask(row: Row): TaskRecord {
  return {
    id: row.id as string,
    caseId: row.case_id as string | null,
    title: row.title as string,
    status: row.status as TaskRecord['status'],
    priority: row.priority as TaskRecord['priority'],
    dueDate: row.due_date as string | null,
    description: row.description as string | null,
    notes: row.notes as string | null,
    sourceType: (row.source_type as TaskRecord['sourceType'] | null) ?? null,
    sourceId: (row.source_id as string | null) ?? null,
    draftId: (row.draft_id as string | null) ?? null,
    archivedAt: row.archived_at as string | null,
    completedAt: row.completed_at as string | null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    deletedAt: row.deleted_at as string | null,
    caseName: row.case_name as string | null
  };
}

function toCalendarEvent(row: Row): CalendarEventRecord {
  return { id: row.id as string, sourceId: row.id as string, source: 'calendar', caseId: row.case_id as string | null, title: row.title as string, eventType: row.event_type as CalendarEventRecord['eventType'], startAt: row.start_at as string, endAt: row.end_at as string | null, notes: row.notes as string | null, createdAt: row.created_at as string, updatedAt: row.updated_at as string, deletedAt: row.deleted_at as string | null, caseName: row.case_name as string | null };
}

function taskCalendarEvent(row: Row): CalendarEventRecord {
  const date = row.due_date as string;
  return { id: `task:${row.id as string}`, sourceId: row.id as string, source: 'task', caseId: row.case_id as string | null, title: row.title as string, eventType: '截止日期', startAt: new Date(date + "T00:00:00").toISOString(), endAt: null, notes: null, createdAt: '', updatedAt: '', deletedAt: null, caseName: row.case_name as string | null };
}

function hearingCalendarEvent(row: Row): CalendarEventRecord {
  const date = row.hearing_date as string;
  return { id: `hearing:${row.id as string}`, sourceId: row.id as string, source: 'hearing', caseId: row.id as string, title: '开庭', eventType: '庭审', startAt: new Date(date + "T00:00:00").toISOString(), endAt: null, notes: null, createdAt: '', updatedAt: '', deletedAt: null, caseName: row.case_name as string };
}

function localDay(value: string): string {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}