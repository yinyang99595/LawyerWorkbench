import { fileCopy } from '../storage/file-copy';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import type { ApplicationLogger } from '../logging/logger';
import type { FileStorageService, StoredFile } from '../storage/file-storage-service';
import { DatabaseService, type SqlParameter } from '../database/database-connection';
import { WorkspaceMutationCoordinator } from '../storage/workspace-mutation-coordinator';
import { DOCUMENT_STATUSES, documentCreateSchema, documentIdSchema, documentListSchema, documentUpdateSchema, type DocumentContent, type DocumentCreateInput, type DocumentInput, type DocumentListRequest, type DocumentListResult, type DocumentRecord, type DocumentUpdateInput, type SelectedDocumentFile } from '../../shared/documents';

const allowedExtensions = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.jpg', '.jpeg', '.png']);
const READABLE_CONTENT_LIMIT = 2 * 1024 * 1024;
const mimeByExtension: Record<string, string> = { '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.txt': 'text/plain', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
type PendingUpload = SelectedDocumentFile & { sourcePath: string; expiresAt: number };
type DocumentRow = Record<string, SqlParameter> & { id: string; case_id: string; title: string; document_type: string; document_date: string | null; status: string; description: string | null; notes: string | null; storage_key: string; original_file_name: string; mime_type: string | null; file_size: number; sha256: string; archived_at: string | null; created_at: string; updated_at: string; deleted_at: string | null; case_name: string; };
const columns = 'd.id, d.case_id, d.title, d.document_type, d.document_date, d.status, d.description, d.notes, d.storage_key, d.original_file_name, d.mime_type, d.file_size, d.sha256, d.archived_at, d.created_at, d.updated_at, d.deleted_at, c.case_name';

export class DocumentService {
  private readonly pendingUploads = new Map<string, PendingUpload>();
  public constructor(
    private readonly database: DatabaseService,
    private readonly files: FileStorageService,
    private readonly mutations: WorkspaceMutationCoordinator,
    private readonly logger?: ApplicationLogger
  ) {}

  public async selectFile(): Promise<SelectedDocumentFile | null> {
    const { dialog } = await import('electron');
    const selected = await dialog.showOpenDialog({ title: '选择文书文件', properties: ['openFile'], filters: [{ name: '支持的文书文件', extensions: [...allowedExtensions].map((value) => value.slice(1)) }] });
    const sourcePath = selected.filePaths[0]; if (selected.canceled || !sourcePath) return null;
    return this.prepareUpload(sourcePath);
  }

  public async prepareUpload(sourcePath: string): Promise<SelectedDocumentFile> {
    const extension = extname(sourcePath).toLowerCase(); if (!allowedExtensions.has(extension)) throw new Error('不支持该文件类型。');
    const stored = await import('node:fs/promises').then(({ stat }) => stat(sourcePath)); if (!stored.isFile()) throw new Error('只能选择普通文件。');
    const uploadToken = randomUUID(); const metadata = { uploadToken, originalFileName: sourcePath.split(/[\\/]/).pop() ?? '未命名文件', mimeType: mimeByExtension[extension] ?? null, fileSize: stored.size };
    this.pendingUploads.set(uploadToken, { ...metadata, sourcePath, expiresAt: Date.now() + 15 * 60 * 1000 });
    return metadata;
  }

  public async create(raw: DocumentCreateInput): Promise<DocumentRecord> {
    const input = documentCreateSchema.parse(raw); const pending = this.consumeUpload(input.uploadToken); const now = new Date().toISOString(); const id = randomUUID();
    await this.mutations.createFile(
      { entityType: 'document', entityId: id, sourcePath: pending.sourcePath, mimeType: pending.mimeType ?? undefined },
      (tx, stored) => { this.ensureActiveCase(tx, input.caseId); tx.run('INSERT INTO documents (id, case_id, title, document_type, document_date, status, description, notes, storage_key, original_file_name, mime_type, file_size, sha256, archived_at, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)', params(input, id, stored, now)); }
    );
    await this.logger?.write('info', 'document_created', id); return this.requireDocument(id);
  }

  public async get(raw: string | { id: string }): Promise<DocumentRecord | null> { const { id } = documentIdSchema.parse(typeof raw === 'string' ? { id: raw } : raw); return this.database.read((tx) => { const row = tx.select<DocumentRow>(`SELECT ${columns} FROM documents d INNER JOIN cases c ON c.id = d.case_id WHERE d.id = ?`, [id])[0]; return row ? toRecord(row) : null; }); }
  public async update(raw: DocumentUpdateInput): Promise<DocumentRecord> { const input = documentUpdateSchema.parse(raw); const existing = await this.requireDocument(input.id); if (existing.deletedAt) throw new Error('已删除文书不能直接编辑，请先恢复。'); const now = new Date().toISOString(); await this.database.transaction((tx) => { this.ensureActiveCase(tx, input.caseId); tx.run('UPDATE documents SET case_id = ?, title = ?, document_type = ?, document_date = ?, status = ?, description = ?, notes = ?, archived_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [input.caseId, input.title, input.documentType, input.documentDate, input.status, input.description, input.notes, input.status === '已归档' ? (existing.archivedAt ?? now) : null, now, input.id]); }); await this.logger?.write('info', 'document_updated', input.id); return this.requireDocument(input.id); }
  public async list(raw: DocumentListRequest): Promise<DocumentListResult> { const request = documentListSchema.parse(raw); const { where, parameters } = conditions(request); const sort = { documentDate: 'd.document_date', createdAt: 'd.created_at', updatedAt: 'd.updated_at', fileSize: 'd.file_size' }[request.sortBy]; return this.database.read((tx) => { const total = Number(tx.select<{ total: number }>(`SELECT COUNT(*) AS total FROM documents d ${where}`, parameters)[0]?.total ?? 0); const rows = tx.select<DocumentRow>(`SELECT ${columns} FROM documents d INNER JOIN cases c ON c.id = d.case_id ${where} ORDER BY ${sort} ${request.sortDirection.toUpperCase()}, d.id DESC LIMIT ? OFFSET ?`, [...parameters, request.limit, request.offset]); return { items: rows.map(toRecord), total }; }); }
  public async archive(raw: { id: string }): Promise<DocumentRecord> { return this.setArchive(raw, true); }
  public async unarchive(raw: { id: string }): Promise<DocumentRecord> { return this.setArchive(raw, false); }
  public async remove(raw: { id: string }): Promise<void> { const { id } = documentIdSchema.parse(raw); const document = await this.requireDocument(id); if (document.deletedAt) throw new Error('文书已删除。'); const now = new Date().toISOString(); await this.mutations.deleteFile({ entityType: 'document', entityId: id, storageKey: document.storageKey }, (tx) => tx.run('UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [now, now, id])); await this.logger?.write('info', 'document_deleted', id); }
  public async restore(raw: { id: string }): Promise<DocumentRecord> { const { id } = documentIdSchema.parse(raw); const document = await this.requireDocument(id); if (!document.deletedAt) throw new Error('文书未删除。'); const now = new Date().toISOString(); await this.mutations.restoreFile({ entityType: 'document', entityId: id, storageKey: document.storageKey }, (tx) => tx.run('UPDATE documents SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL', [now, id])); await this.logger?.write('info', 'document_restored', id); return this.requireDocument(id); }
  public async open(raw: { id: string }, exporting = false) {
    const document = await this.requireDocument(documentIdSchema.parse(raw).id);
    if (document.deletedAt) throw new Error('已删除文书不能打开。');
    return fileCopy(this.files, document, exporting);
  }

  /** 只读文本内容,仅供应用内专注阅读:限定 .txt、大小上限,并复核存储完整性。 */
  public async readContent(raw: { id: string }): Promise<DocumentContent> {
    const document = await this.requireDocument(documentIdSchema.parse(raw).id);
    if (document.deletedAt) throw new Error('已删除文书不能阅读。');
    if (extname(document.originalFileName).toLowerCase() !== '.txt') throw new Error('该文件类型不支持应用内阅读，请打开只读副本。');
    if (document.fileSize > READABLE_CONTENT_LIMIT) throw new Error('文件过大，无法在应用内加载，请打开只读副本。');
    let buffer: Buffer;
    try {
      buffer = await this.files.read(document.storageKey);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('原文件缺失，请检查存储或从备份恢复。');
      throw new Error('无法读取文件，请检查文件是否被占用。');
    }
    if (buffer.length !== document.fileSize) throw new Error('文件完整性校验失败，请核对备份。');
    return { content: buffer.toString('utf8').replace(/^\uFEFF/, ''), mimeType: 'text/plain', fileSize: document.fileSize };
  }

  public async selectMany() {
    const { dialog } = await import('electron');
    const result = await dialog.showOpenDialog({ title: '批量添加文书', properties: ['openFile', 'multiSelections'],
      filters: [{ name: '支持的文书文件', extensions: [...allowedExtensions].map(value => value.slice(1)) }] });
    if (result.canceled) return [];
    return Promise.all(result.filePaths.map(path => this.prepareUpload(path)));
  }

  private consumeUpload(token: string): PendingUpload { const upload = this.pendingUploads.get(token); this.pendingUploads.delete(token); if (!upload || upload.expiresAt < Date.now()) throw new Error('文件选择已过期，请重新选择。'); return upload; }
  private ensureActiveCase(tx: { select<T extends Record<string, SqlParameter>>(statement: string, parameters?: SqlParameter[]): T[] }, caseId: string): void { if (!tx.select<{ id: string }>('SELECT id FROM cases WHERE id = ? AND deleted_at IS NULL', [caseId])[0]) throw new Error('所属案件不存在或已删除。'); }
  private async setArchive(raw: { id: string }, archive: boolean): Promise<DocumentRecord> { const { id } = documentIdSchema.parse(raw); const now = new Date().toISOString(); await this.database.transaction((tx) => tx.run('UPDATE documents SET status = ?, archived_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [archive ? '已归档' : '已定稿', archive ? now : null, now, id])); const record = await this.requireDocument(id); if (record.deletedAt || (archive && !record.archivedAt) || (!archive && record.archivedAt)) throw new Error('文书状态未能更新。'); await this.logger?.write('info', archive ? 'document_archived' : 'document_unarchived', id); return record; }
  private async requireDocument(id: string): Promise<DocumentRecord> { const record = await this.get(id); if (!record) throw new Error('文书不存在或已被永久删除。'); return record; }
}
function params(input: DocumentInput, id: string, file: StoredFile, now: string): SqlParameter[] { return [id, input.caseId, input.title, input.documentType, input.documentDate, input.status, input.description, input.notes, file.storageKey, file.originalName, file.mimeType, file.size, file.sha256, now, now]; }
function conditions(request: DocumentListRequest): { where: string; parameters: SqlParameter[] } { const clauses: string[] = []; const parameters: SqlParameter[] = []; if (request.scope === 'deleted') clauses.push('d.deleted_at IS NOT NULL'); else { clauses.push('d.deleted_at IS NULL'); if (request.scope === 'active') clauses.push('d.archived_at IS NULL'); if (request.scope === 'archived') clauses.push('d.archived_at IS NOT NULL'); } if (!request.caseId && request.scope === 'all') clauses.push('EXISTS (SELECT 1 FROM cases parent WHERE parent.id=d.case_id AND parent.deleted_at IS NULL)'); if (request.caseId) { clauses.push('d.case_id = ?'); parameters.push(request.caseId); } if (request.documentType) { clauses.push('d.document_type = ?'); parameters.push(request.documentType); } if (request.status) { clauses.push('d.status = ?'); parameters.push(request.status); } if (request.query) { clauses.push("d.title LIKE ? ESCAPE '\\'"); parameters.push(`%${request.query.replace(/([%_\\])/g, '\\$1')}%`); } return { where: `WHERE ${clauses.join(' AND ')}`, parameters }; }
function toRecord(row: DocumentRow): DocumentRecord { if (!DOCUMENT_STATUSES.includes(row.status as DocumentRecord['status'])) throw new Error('数据库中的文书状态无效。'); return { id: row.id, caseId: row.case_id, title: row.title, documentType: row.document_type, documentDate: row.document_date, status: row.status as DocumentRecord['status'], description: row.description, notes: row.notes, storageKey: row.storage_key, originalFileName: row.original_file_name, mimeType: row.mime_type, fileSize: Number(row.file_size), sha256: row.sha256, archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at, caseName: row.case_name }; }
