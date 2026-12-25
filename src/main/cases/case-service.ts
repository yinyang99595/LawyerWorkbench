import { randomUUID } from 'node:crypto';
import type { ApplicationLogger } from '../logging/logger';
import { DatabaseService, type DatabaseTransaction, type SqlParameter } from '../database/database-connection';
import {
  CASE_STATUSES,
  caseCreateSchema,
  caseIdSchema,
  caseListSchema,
  caseStatusSchema,
  caseUpdateSchema,
  type CaseClientRecord, type CaseCounts, type CaseCreateInput,
  type CaseDashboard,
  type CaseInput,
  type CaseListRequest,
  type CaseListResult,
  type CaseRecord,
  type CaseStatus,
  type CaseUpdateInput
} from '../../shared/cases';

type CaseRow = Record<string, SqlParameter> & {
  id: string;
  case_name: string;
  case_number: string | null;
  case_type: string;
  status: string;
  court: string | null;
  judge: string | null;
  filing_date: string | null;
  hearing_date: string | null;
  amount: string | null;
  description: string | null;
  notes: string | null;
  primary_client_id: string | null;
  primary_client_name: string | null;
  archived_at: string | null;
  archived_from_status: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

const SELECT_CASE_COLUMNS = `
  id, case_name, case_number, case_type, status, court, judge, filing_date, hearing_date,
  amount, description, notes,
  (SELECT client_id FROM case_clients WHERE case_id = cases.id AND is_primary = 1) AS primary_client_id,
  (SELECT cl.name FROM case_clients cc INNER JOIN clients cl ON cl.id = cc.client_id
    WHERE cc.case_id = cases.id AND cc.is_primary = 1 AND cl.deleted_at IS NULL) AS primary_client_name,
  archived_at, archived_from_status, created_at, updated_at, deleted_at
`;

const inProgressStatuses: CaseStatus[] = ['委托', '立案', '审理中', '执行中'];

export class CaseService {
  public constructor(private readonly database: DatabaseService, private readonly logger?: ApplicationLogger) {}

  public async create(rawInput: CaseCreateInput): Promise<CaseRecord> {
    const input = caseCreateSchema.parse(rawInput);
    const now = new Date().toISOString();
    const id = randomUUID();
    await this.database.transaction((transaction) => {
      transaction.run(`
        INSERT INTO cases (
          id, case_name, case_number, case_type, status, court, judge, filing_date, hearing_date,
          amount, description, notes, archived_at, archived_from_status, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL)
      `, caseParameters({ ...input, id, createdAt: now, updatedAt: now }));
      syncPrimaryClient(transaction, id, input.primaryClientId, now);
    });
    await this.logger?.write('info', 'case_created', id);
    return this.requireCase(id);
  }

  public async get(rawId: string | { id: string }): Promise<CaseRecord | null> {
    const { id } = caseIdSchema.parse(typeof rawId === 'string' ? { id: rawId } : rawId);
    return this.database.read((transaction) => {
      const row = transaction.select<CaseRow>(`SELECT ${SELECT_CASE_COLUMNS} FROM cases WHERE id = ?`, [id])[0];
      return row ? toCaseRecord(row) : null;
    });
  }

  public async update(rawInput: CaseUpdateInput): Promise<CaseRecord> {
    const input = caseUpdateSchema.parse(rawInput);
    const existing = await this.requireCase(input.id);
    if (existing.deletedAt) {
      throw new Error('已删除案件不能直接编辑，请先恢复。');
    }
    const now = new Date().toISOString();
    await this.database.transaction((transaction) => {
      transaction.run(`
        UPDATE cases SET
          case_name = ?, case_number = ?, case_type = ?, status = ?, court = ?, judge = ?, filing_date = ?, hearing_date = ?,
          amount = ?, description = ?, notes = ?, archived_at = ?, archived_from_status = ?, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL
      `, [
        input.caseName, input.caseNumber, input.caseType, input.status, input.court, input.judge, input.filingDate, input.hearingDate,
        input.amount, input.description, input.notes,
        input.status === '已归档' ? (existing.archivedAt ?? now) : null,
        input.status === '已归档' ? (existing.archivedFromStatus ?? existing.status) : null,
        now, input.id
      ]);
      syncPrimaryClient(transaction, input.id, input.primaryClientId, now);
    });
    await this.logger?.write('info', 'case_updated', input.id);
    return this.requireCase(input.id);
  }

  public async setStatus(rawInput: { id: string; status: CaseStatus }): Promise<CaseRecord> {
    const input = caseStatusSchema.parse(rawInput);
    if (input.status === '已归档') {
      return this.archive({ id: input.id });
    }
    const now = new Date().toISOString();
    await this.database.transaction((transaction) => {
      transaction.run(`
        UPDATE cases SET status = ?, archived_at = NULL, archived_from_status = NULL, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL
      `, [input.status, now, input.id]);
    });
    await this.ensureActiveCase(input.id);
    await this.logger?.write('info', 'case_status_updated', input.id);
    return this.requireCase(input.id);
  }

  public async archive(rawId: { id: string }): Promise<CaseRecord> {
    const { id } = caseIdSchema.parse(rawId);
    const now = new Date().toISOString();
    await this.database.transaction((transaction) => {
      transaction.run(`
        UPDATE cases SET
          archived_from_status = CASE WHEN status = '已归档' THEN archived_from_status ELSE status END,
          status = '已归档', archived_at = COALESCE(archived_at, ?), updated_at = ?
        WHERE id = ? AND deleted_at IS NULL
      `, [now, now, id]);
    });
    await this.ensureActiveCase(id);
    await this.logger?.write('info', 'case_archived', id);
    return this.requireCase(id);
  }

  public async unarchive(rawId: { id: string }): Promise<CaseRecord> {
    const { id } = caseIdSchema.parse(rawId);
    const now = new Date().toISOString();
    await this.database.transaction((transaction) => {
      transaction.run(`
        UPDATE cases SET status = COALESCE(archived_from_status, '已结案'), archived_at = NULL,
          archived_from_status = NULL, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL AND archived_at IS NOT NULL
      `, [now, id]);
    });
    await this.ensureActiveCase(id);
    await this.logger?.write('info', 'case_unarchived', id);
    return this.requireCase(id);
  }

  public async remove(rawId: { id: string }): Promise<void> {
    const { id } = caseIdSchema.parse(rawId);
    const now = new Date().toISOString();
    await this.database.transaction((transaction) => {
      transaction.run('UPDATE cases SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [now, now, id]);
    });
    await this.ensureDeletedCase(id);
    await this.logger?.write('info', 'case_deleted', id);
  }

  public async restore(rawId: { id: string }): Promise<CaseRecord> {
    const { id } = caseIdSchema.parse(rawId);
    const now = new Date().toISOString();
    await this.database.transaction((transaction) => {
      transaction.run('UPDATE cases SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL', [now, id]);
    });
    const restored = await this.requireCase(id);
    if (restored.deletedAt) {
      throw new Error('案件无法恢复。');
    }
    await this.logger?.write('info', 'case_restored', id);
    return restored;
  }

  /**
   * 统计当前筛选条件下的范围与状态数量。
   * 范围计数只应用关键词与类型,状态计数只应用关键词、类型与当前范围,
   * 这样切换范围或状态时,药丸上的数字仍然是可以直接比较的。
   */
  public async count(rawRequest: CaseListRequest): Promise<CaseCounts> {
    const request = caseListSchema.parse(rawRequest);
    const scopeConditions = buildSharedConditions(request);
    const statusConditions = buildListConditions({ ...request, status: undefined });
    return this.database.read((transaction) => {
      const scopeRows = transaction.select<{ bucket: string; total: number }>(
        `SELECT CASE WHEN deleted_at IS NOT NULL THEN 'deleted' WHEN archived_at IS NOT NULL THEN 'archived' ELSE 'active' END AS bucket,
                COUNT(*) AS total FROM cases ${scopeConditions.where} GROUP BY bucket`,
        scopeConditions.parameters
      );
      const statusRows = transaction.select<{ status: string; total: number }>(
        `SELECT status, COUNT(*) AS total FROM cases ${statusConditions.where} GROUP BY status`,
        statusConditions.parameters
      );
      const scope: CaseCounts['scope'] = { active: 0, archived: 0, deleted: 0 };
      for (const row of scopeRows) {
        if (row.bucket in scope) scope[row.bucket as keyof CaseCounts['scope']] = Number(row.total);
      }
      const status: Record<string, number> = {};
      for (const row of statusRows) status[row.status] = Number(row.total);
      return { scope, status };
    });
  }

  public async list(rawRequest: CaseListRequest): Promise<CaseListResult> {
    const request = caseListSchema.parse(rawRequest);
    const { where, parameters } = buildListConditions(request);
    const orderBy = { updatedAt: 'updated_at', createdAt: 'created_at', hearingDate: 'hearing_date' }[request.sortBy];
    return this.database.read((transaction) => {
      const count = transaction.select<{ total: number }>(`SELECT COUNT(*) AS total FROM cases ${where}`, parameters)[0]?.total ?? 0;
      const rows = transaction.select<CaseRow>(`
        SELECT ${SELECT_CASE_COLUMNS} FROM cases ${where}
        ORDER BY ${orderBy} ${request.sortDirection.toUpperCase()}, id DESC LIMIT ? OFFSET ?
      `, [...parameters, request.limit, request.offset]);
      return { items: rows.map(toCaseRecord), total: Number(count) };
    });
  }

  public async getDashboard(): Promise<CaseDashboard> {
    const today = localDate();
    const thirtyDaysLater = localDate(30);
    const tomorrow = localDate(1);
    return this.database.read((transaction) => {
      const currentCaseCount = Number(transaction.select<{ total: number }>(
        'SELECT COUNT(*) AS total FROM cases WHERE deleted_at IS NULL AND archived_at IS NULL'
      )[0]?.total ?? 0);
      const inProgressCaseCount = Number(transaction.select<{ total: number }>(
        `SELECT COUNT(*) AS total FROM cases WHERE deleted_at IS NULL AND archived_at IS NULL AND status IN (${inProgressStatuses.map(() => '?').join(', ')})`,
        inProgressStatuses
      )[0]?.total ?? 0);
      const upcomingHearings = transaction.select<CaseRow>(`
        SELECT ${SELECT_CASE_COLUMNS} FROM cases
        WHERE deleted_at IS NULL AND archived_at IS NULL AND hearing_date >= ? AND hearing_date < ?
        ORDER BY hearing_date ASC, id
      `, [today, thirtyDaysLater]).map(toCaseRecord);
      const recentCases = transaction.select<CaseRow>(`
        SELECT ${SELECT_CASE_COLUMNS} FROM cases WHERE deleted_at IS NULL AND archived_at IS NULL
        ORDER BY updated_at DESC LIMIT 5
      `).map(toCaseRecord);
      const deadlines = transaction.select<CaseDashboard['deadlines'][number]>(`
        SELECT t.id, t.title, t.due_date AS dueDate, t.case_id AS caseId, c.case_name AS caseName
        FROM tasks t LEFT JOIN cases c ON c.id=t.case_id AND c.deleted_at IS NULL
        WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND t.status NOT IN ('已完成','已取消','已归档')
          AND t.due_date <= ? ORDER BY t.due_date, t.id`, [localDate(7)]);
      const appointments = transaction.select<CaseDashboard['appointments'][number]>(`
        SELECT e.id, e.title, e.start_at AS startAt, e.case_id AS caseId, c.case_name AS caseName
        FROM calendar_events e LEFT JOIN cases c ON c.id=e.case_id AND c.deleted_at IS NULL
        WHERE e.deleted_at IS NULL AND julianday(e.start_at) >= julianday(?) AND julianday(e.start_at) < julianday(?)
        ORDER BY julianday(e.start_at), e.id`, [today, tomorrow].map(day => new Date(day + 'T00:00:00').toISOString()));
      return { today, deadlines, appointments, currentCaseCount, inProgressCaseCount, upcomingHearings, recentCases };
    });
  }

  public async getClients(rawId: { id: string }): Promise<CaseClientRecord[]> {
    const { id } = caseIdSchema.parse(rawId);
    return this.database.read((transaction) => transaction.select<{ id: string; name: string; client_type: string; phone: string | null; email: string | null; is_primary: number; deleted_at: string | null }>(`
      SELECT cl.id, cl.name, cl.client_type, cl.phone, cl.email, cc.is_primary, cl.deleted_at
      FROM case_clients cc INNER JOIN clients cl ON cl.id = cc.client_id WHERE cc.case_id = ? ORDER BY cc.is_primary DESC, cl.name COLLATE NOCASE ASC
    `, [id]).map((row) => ({ id: row.id, name: row.name, clientType: row.client_type, phone: row.phone, email: row.email, isPrimary: row.is_primary === 1, deletedAt: row.deleted_at })));
  }

  private async requireCase(id: string): Promise<CaseRecord> {
    const record = await this.get({ id });
    if (!record) {
      throw new Error('案件不存在或已被永久删除。');
    }
    return record;
  }

  private async ensureActiveCase(id: string): Promise<void> {
    const record = await this.requireCase(id);
    if (record.deletedAt) {
      throw new Error('案件不存在或已删除。');
    }
  }

  private async ensureDeletedCase(id: string): Promise<void> {
    const record = await this.requireCase(id);
    if (!record.deletedAt) {
      throw new Error('案件不存在或已删除。');
    }
  }
}

function caseParameters(input: CaseInput & { id: string; createdAt: string; updatedAt: string }): SqlParameter[] {
  return [
    input.id, input.caseName, input.caseNumber, input.caseType, input.status, input.court, input.judge, input.filingDate,
    input.hearingDate, input.amount, input.description, input.notes, input.createdAt, input.updatedAt
  ];
}

function buildListConditions(request: CaseListRequest): { where: string; parameters: SqlParameter[] } {
  const conditions: string[] = [];
  const parameters: SqlParameter[] = [];
  if (request.scope === 'deleted') {
    conditions.push('deleted_at IS NOT NULL');
  } else {
    conditions.push('deleted_at IS NULL');
    if (request.scope === 'active') conditions.push('archived_at IS NULL');
    if (request.scope === 'archived') conditions.push('archived_at IS NOT NULL');
  }
  if (request.status) {
    conditions.push('status = ?');
    parameters.push(request.status);
  }
  if (request.caseType) {
    conditions.push('case_type = ?');
    parameters.push(request.caseType);
  }
  if (request.query) {
    const pattern = `%${escapeLike(request.query)}%`;
    conditions.push("(case_name LIKE ? ESCAPE '\\' OR case_number LIKE ? ESCAPE '\\' OR court LIKE ? ESCAPE '\\')");
    parameters.push(pattern, pattern, pattern);
  }
  return { where: `WHERE ${conditions.join(' AND ')}`, parameters };
}

/** 只应用关键词与案件类型,用于统计各范围/状态下的数量。 */
function buildSharedConditions(request: CaseListRequest): { where: string; parameters: SqlParameter[] } {
  const conditions: string[] = [];
  const parameters: SqlParameter[] = [];
  if (request.caseType) {
    conditions.push('case_type = ?');
    parameters.push(request.caseType);
  }
  if (request.query) {
    const pattern = `%${escapeLike(request.query)}%`;
    conditions.push("(case_name LIKE ? ESCAPE '\\' OR case_number LIKE ? ESCAPE '\\' OR court LIKE ? ESCAPE '\\')");
    parameters.push(pattern, pattern, pattern);
  }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', parameters };
}

function escapeLike(value: string): string {
  return value.replace(/([%_\\])/g, '\\$1');
}

function syncPrimaryClient(transaction: DatabaseTransaction, caseId: string, clientId: string | null, createdAt: string): void {
  if (clientId) {
    const client = transaction.select<{ id: string }>('SELECT id FROM clients WHERE id = ? AND deleted_at IS NULL', [clientId])[0];
    if (!client) {
      throw new Error('关联客户不存在或已删除。');
    }
  }
  transaction.run('DELETE FROM case_clients WHERE case_id = ? AND is_primary = 1', [caseId]);
  if (clientId) {
    transaction.run(`
      INSERT INTO case_clients (case_id, client_id, is_primary, created_at) VALUES (?, ?, 1, ?)
      ON CONFLICT(case_id, client_id) DO UPDATE SET is_primary = 1
    `, [caseId, clientId, createdAt]);
  }
}

function toCaseRecord(row: CaseRow): CaseRecord {
  if (!CASE_STATUSES.includes(row.status as CaseStatus)) {
    throw new Error('数据库中的案件状态无效。');
  }
  return {
    id: row.id,
    caseName: row.case_name,
    caseNumber: row.case_number,
    caseType: row.case_type,
    status: row.status as CaseStatus,
    court: row.court,
    judge: row.judge,
    filingDate: row.filing_date,
    hearingDate: row.hearing_date,
    amount: row.amount,
    description: row.description,
    notes: row.notes,
    primaryClientId: row.primary_client_id,
    primaryClientName: row.primary_client_name,
    archivedAt: row.archived_at,
    archivedFromStatus: row.archived_from_status as CaseStatus | null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at
  };
}

function localDate(offsetDays = 0): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offsetDays);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
