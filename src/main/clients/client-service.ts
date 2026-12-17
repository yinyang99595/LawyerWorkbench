import { randomUUID } from 'node:crypto';
import type { ApplicationLogger } from '../logging/logger';
import { DatabaseService, type SqlParameter } from '../database/database-connection';
import {
  clientCreateSchema, clientIdSchema, clientListSchema, clientUpdateSchema,
  type ClientCaseRecord, type ClientCreateInput, type ClientDashboard, type ClientListRequest, type ClientListResult, type ClientRecord, type ClientUpdateInput
} from '../../shared/clients';

type ClientRow = Record<string, SqlParameter> & { id: string; name: string; client_type: string; phone: string | null; email: string | null; address: string | null; notes: string | null; archived_at: string | null; created_at: string; updated_at: string; deleted_at: string | null; case_count: number; };
const clientColumns = `clients.id, clients.name, clients.client_type, clients.phone, clients.email, clients.address, clients.notes, clients.archived_at, clients.created_at, clients.updated_at, clients.deleted_at, (SELECT COUNT(*) FROM case_clients cc INNER JOIN cases c ON c.id = cc.case_id WHERE cc.client_id = clients.id AND c.deleted_at IS NULL) AS case_count`;

export class ClientService {
  public constructor(private readonly database: DatabaseService, private readonly logger?: ApplicationLogger) {}

  public async create(rawInput: ClientCreateInput): Promise<ClientRecord> {
    const input = clientCreateSchema.parse(rawInput);
    const id = randomUUID(); const now = new Date().toISOString();
    await this.database.transaction((tx) => tx.run('INSERT INTO clients (id, name, client_type, phone, email, address, notes, archived_at, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)', [id, input.name, input.clientType, input.phone, input.email, input.address, input.notes, now, now]));
    await this.logger?.write('info', 'client_created', id);
    return this.requireClient(id);
  }

  public async get(rawId: string | { id: string }): Promise<ClientRecord | null> {
    const { id } = clientIdSchema.parse(typeof rawId === 'string' ? { id: rawId } : rawId);
    return this.database.read((tx) => { const row = tx.select<ClientRow>(`SELECT ${clientColumns} FROM clients WHERE clients.id = ?`, [id])[0]; return row ? toClient(row) : null; });
  }

  public async update(rawInput: ClientUpdateInput): Promise<ClientRecord> {
    const input = clientUpdateSchema.parse(rawInput); const existing = await this.requireClient(input.id);
    if (existing.deletedAt) throw new Error('已删除客户不能直接编辑，请先恢复。');
    const now = new Date().toISOString();
    await this.database.transaction((tx) => tx.run('UPDATE clients SET name = ?, client_type = ?, phone = ?, email = ?, address = ?, notes = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [input.name, input.clientType, input.phone, input.email, input.address, input.notes, now, input.id]));
    await this.logger?.write('info', 'client_updated', input.id);
    return this.requireClient(input.id);
  }

  public async archive(rawId: { id: string }): Promise<ClientRecord> { return this.setArchive(rawId, true); }
  public async unarchive(rawId: { id: string }): Promise<ClientRecord> { return this.setArchive(rawId, false); }

  public async remove(rawId: { id: string }): Promise<void> {
    const { id } = clientIdSchema.parse(rawId); const now = new Date().toISOString();
    await this.database.transaction((tx) => tx.run('UPDATE clients SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [now, now, id]));
    const record = await this.requireClient(id); if (!record.deletedAt) throw new Error('客户不存在或已删除。');
    await this.logger?.write('info', 'client_deleted', id);
  }

  public async restore(rawId: { id: string }): Promise<ClientRecord> {
    const { id } = clientIdSchema.parse(rawId); const now = new Date().toISOString();
    await this.database.transaction((tx) => tx.run('UPDATE clients SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL', [now, id]));
    const record = await this.requireClient(id); if (record.deletedAt) throw new Error('客户无法恢复。');
    await this.logger?.write('info', 'client_restored', id); return record;
  }

  public async list(rawRequest: ClientListRequest): Promise<ClientListResult> {
    const request = clientListSchema.parse(rawRequest); const { where, parameters } = buildConditions(request);
    const orderBy = { name: 'name COLLATE NOCASE', createdAt: 'created_at', updatedAt: 'updated_at', caseCount: 'case_count' }[request.sortBy];
    return this.database.read((tx) => {
      const total = Number(tx.select<{ total: number }>(`SELECT COUNT(*) AS total FROM clients ${where}`, parameters)[0]?.total ?? 0);
      const rows = tx.select<ClientRow>(`SELECT ${clientColumns} FROM clients ${where} ORDER BY ${orderBy} ${request.sortDirection.toUpperCase()}, clients.id DESC LIMIT ? OFFSET ?`, [...parameters, request.limit, request.offset]);
      return { items: rows.map(toClient), total };
    });
  }

  public async getCases(rawId: { id: string }): Promise<ClientCaseRecord[]> {
    const { id } = clientIdSchema.parse(rawId);
    return this.database.read((tx) => tx.select<{ id: string; case_name: string; case_number: string | null; case_type: string; status: string; updated_at: string; deleted_at: string | null }>(`
      SELECT c.id, c.case_name, c.case_number, c.case_type, c.status, c.updated_at, c.deleted_at
      FROM case_clients cc INNER JOIN cases c ON c.id = cc.case_id WHERE cc.client_id = ? AND c.deleted_at IS NULL ORDER BY c.updated_at DESC
    `, [id]).map((row) => ({ id: row.id, caseName: row.case_name, caseNumber: row.case_number, caseType: row.case_type, status: row.status, updatedAt: row.updated_at, deletedAt: row.deleted_at })));
  }

  public async getDashboard(): Promise<ClientDashboard> {
    return this.database.read((tx) => {
      const totalClientCount = Number(tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM clients WHERE deleted_at IS NULL AND archived_at IS NULL')[0]?.total ?? 0);
      const recentCreatedClients = tx.select<ClientRow>(`SELECT ${clientColumns} FROM clients WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY created_at DESC LIMIT 5`).map(toClient);
      const recentUpdatedClients = tx.select<ClientRow>(`SELECT ${clientColumns} FROM clients WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 5`).map(toClient);
      return { totalClientCount, recentCreatedClients, recentUpdatedClients };
    });
  }

  private async setArchive(rawId: { id: string }, archive: boolean): Promise<ClientRecord> {
    const { id } = clientIdSchema.parse(rawId); const now = new Date().toISOString();
    await this.database.transaction((tx) => tx.run('UPDATE clients SET archived_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [archive ? now : null, now, id]));
    const record = await this.requireClient(id); if (record.deletedAt || (archive && !record.archivedAt) || (!archive && record.archivedAt)) throw new Error('客户状态未能更新。');
    await this.logger?.write('info', archive ? 'client_archived' : 'client_unarchived', id); return record;
  }

  private async requireClient(id: string): Promise<ClientRecord> { const client = await this.get(id); if (!client) throw new Error('客户不存在或已被永久删除。'); return client; }
}

function buildConditions(request: ClientListRequest): { where: string; parameters: SqlParameter[] } {
  const conditions: string[] = []; const parameters: SqlParameter[] = [];
  if (request.scope === 'deleted') conditions.push('deleted_at IS NOT NULL'); else { conditions.push('deleted_at IS NULL'); if (request.scope === 'active') conditions.push('archived_at IS NULL'); if (request.scope === 'archived') conditions.push('archived_at IS NOT NULL'); }
  if (request.clientType) { conditions.push('client_type = ?'); parameters.push(request.clientType); }
  if (request.query) { const pattern = `%${escapeLike(request.query)}%`; conditions.push("(name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')"); parameters.push(pattern, pattern, pattern); }
  return { where: `WHERE ${conditions.join(' AND ')}`, parameters };
}
function escapeLike(value: string): string { return value.replace(/([%_\\])/g, '\\$1'); }
function toClient(row: ClientRow): ClientRecord { return { id: row.id, name: row.name, clientType: row.client_type, phone: row.phone, email: row.email, address: row.address, notes: row.notes, archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at, caseCount: Number(row.case_count) }; }
