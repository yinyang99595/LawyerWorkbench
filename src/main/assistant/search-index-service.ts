import { createHash, randomUUID } from 'node:crypto';
import { SEARCH_INDEX_VERSION, type SearchIndexStats, type SearchIndexSummary, type SearchSourceType } from '../../shared/search';
import type { DatabaseService, DatabaseTransaction, SqlParameter } from '../database/database-connection';
import type { ApplicationLogger } from '../logging/logger';
import type { FileStorageService } from '../storage/file-storage-service';
import { splitTextIntoChunks } from './text-chunker';

type Row = Record<string, SqlParameter>;

interface FileRef {
  label: string;
  storageKey: string;
  originalFileName: string;
  fileSize: number;
}

interface LoadedSource {
  active: boolean;
  caseId: string | null;
  title: string;
  updatedAt: string;
  sections: string[];
  fileRefs: FileRef[];
}

interface SourceSyncResult {
  status: 'indexed' | 'removed' | 'skipped';
  chunkCount: number;
}

const MAX_TEXT_FILE_SIZE = 2 * 1024 * 1024;
const MAX_EVIDENCE_TEXT_BYTES = 8 * 1024 * 1024;
const SOURCE_TYPES: readonly SearchSourceType[] = ['case', 'client', 'document', 'evidence', 'issue', 'task', 'calendar_event'];

/**
 * 本地检索索引服务。
 * 迁移 11 的触发器会把增删改记录到 search_index_dirty；检索前、启动时或手动重建时增量消费。
 * 文档和证据附件正文仅抽取应用内可读的 .txt 文件（2 MB 以内），其余格式保留元数据索引。
 */
export class SearchIndexService {
  private flushing: Promise<SearchIndexSummary> | null = null;

  public constructor(
    private readonly database: DatabaseService,
    private readonly files?: FileStorageService,
    private readonly logger?: ApplicationLogger
  ) {}

  public async ensureInitialized(): Promise<{ rebuilt: boolean; summary: SearchIndexSummary }> {
    const marker = await this.database.read((tx) =>
      tx.select<{ value: string }>('SELECT value FROM app_metadata WHERE key = ?', ['search_index_version'])[0]?.value
    );
    if (marker === SEARCH_INDEX_VERSION) {
      const summary = await this.flushDirty();
      return { rebuilt: false, summary };
    }
    const summary = await this.rebuildAll();
    return { rebuilt: true, summary };
  }

  public flushDirty(): Promise<SearchIndexSummary> {
    if (this.flushing) return this.flushing;
    this.flushing = this.processDirtyQueue().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  public async rebuildAll(): Promise<SearchIndexSummary> {
    const summary = emptySummary();
    await this.database.transaction((tx) => {
      tx.run('DELETE FROM search_chunks');
      tx.run('DELETE FROM search_index_state');
      tx.run('DELETE FROM search_index_dirty');
    });
    const candidates = await this.database.read((tx) => ({
      case: tx.select<{ id: string }>('SELECT id FROM cases WHERE deleted_at IS NULL').map((row) => row.id),
      client: tx.select<{ id: string }>('SELECT id FROM clients WHERE deleted_at IS NULL').map((row) => row.id),
      document: tx.select<{ id: string }>('SELECT id FROM documents WHERE deleted_at IS NULL').map((row) => row.id),
      evidence: tx.select<{ id: string }>('SELECT id FROM evidence WHERE deleted_at IS NULL').map((row) => row.id),
      issue: tx.select<{ id: string }>('SELECT id FROM issues WHERE deleted_at IS NULL').map((row) => row.id),
      task: tx.select<{ id: string }>('SELECT id FROM tasks WHERE deleted_at IS NULL').map((row) => row.id),
      calendar_event: tx.select<{ id: string }>('SELECT id FROM calendar_events WHERE deleted_at IS NULL').map((row) => row.id)
    }));
    for (const sourceType of SOURCE_TYPES) {
      for (const sourceId of candidates[sourceType]) {
        summary.processed += 1;
        try {
          const result = await this.syncSourceInternal(sourceType, sourceId);
          accumulate(summary, result);
        } catch (error) {
          summary.failed += 1;
          void this.logFailure(sourceType, sourceId, error);
        }
      }
    }
    const now = new Date().toISOString();
    await this.database.transaction((tx) => {
      upsertMetadata(tx, 'search_index_version', SEARCH_INDEX_VERSION, now);
      upsertMetadata(tx, 'search_index_rebuilt_at', now, now);
    });
    await this.logger?.write('info', 'search_index_rebuilt', JSON.stringify({
      processed: summary.processed,
      indexed: summary.indexed,
      removed: summary.removed,
      failed: summary.failed,
      chunkCount: summary.chunkCount
    }));
    return summary;
  }

  public async getStats(): Promise<SearchIndexStats> {
    return this.database.read((tx) => {
      const chunkCount = Number(tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM search_chunks')[0]?.total ?? 0);
      const sourceCount = Number(tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM search_index_state')[0]?.total ?? 0);
      const dirtyCount = Number(tx.select<{ total: number }>('SELECT COUNT(*) AS total FROM search_index_dirty')[0]?.total ?? 0);
      const marker = tx.select<{ value: string }>('SELECT value FROM app_metadata WHERE key = ?', ['search_index_version'])[0]?.value;
      return { chunkCount, sourceCount, dirtyCount, initialized: marker === SEARCH_INDEX_VERSION };
    });
  }

  private async processDirtyQueue(): Promise<SearchIndexSummary> {
    const summary = emptySummary();
    for (let batch = 0; batch < 200; batch += 1) {
      const rows = await this.database.read((tx) => tx.select<Row>(
        'SELECT source_type, source_id, changed_at FROM search_index_dirty ORDER BY changed_at ASC, source_type ASC, source_id ASC LIMIT 200'
      ));
      if (rows.length === 0) break;

      for (const row of rows) {
        const sourceType = getText(row, 'source_type');
        const sourceId = getText(row, 'source_id');
        const changedAt = getText(row, 'changed_at');
        if (!isSourceType(sourceType) || !sourceId) {
          await this.database.transaction((tx) => tx.run('DELETE FROM search_index_dirty WHERE source_type=? AND source_id=? AND changed_at=?', [sourceType, sourceId, changedAt]));
          continue;
        }
        summary.processed += 1;
        try {
          const result = sourceType === 'case' ? await this.syncCaseInternal(sourceId) : await this.syncSourceInternal(sourceType, sourceId);
          accumulate(summary, result);
        } catch (error) {
          summary.failed += 1;
          void this.logFailure(sourceType, sourceId, error);
        }
        await this.database.transaction((tx) => tx.run(
          'DELETE FROM search_index_dirty WHERE source_type=? AND source_id=? AND changed_at=?',
          [sourceType, sourceId, changedAt]
        ));
      }
    }
    return summary;
  }

  private async syncCaseInternal(caseId: string): Promise<SourceSyncResult> {
    const loaded = await this.extractSource('case', caseId);
    if (!loaded.active) {
      await this.removeSource('case', caseId);
      return { status: 'removed', chunkCount: 0 };
    }
    const own = await this.writeLoadedSource('case', caseId, loaded);
    const pendingChildren = await this.database.read((tx) => {
      const indexed = new Set(tx.select<{ source_type: string; source_id: string }>(
        'SELECT source_type, source_id FROM search_index_state WHERE case_id = ?',
        [caseId]
      ).map((row) => `${row.source_type}:${row.source_id}`));
      const children: Array<{ type: SearchSourceType; id: string }> = [];
      const collect = (type: SearchSourceType, rows: { id: string }[]) => {
        for (const row of rows) {
          if (!indexed.has(`${type}:${row.id}`)) children.push({ type, id: row.id });
        }
      };
      collect('document', tx.select<{ id: string }>('SELECT id FROM documents WHERE case_id = ? AND deleted_at IS NULL', [caseId]));
      collect('evidence', tx.select<{ id: string }>('SELECT id FROM evidence WHERE case_id = ? AND deleted_at IS NULL', [caseId]));
      collect('issue', tx.select<{ id: string }>('SELECT id FROM issues WHERE case_id = ? AND deleted_at IS NULL', [caseId]));
      collect('task', tx.select<{ id: string }>('SELECT id FROM tasks WHERE case_id = ? AND deleted_at IS NULL', [caseId]));
      collect('calendar_event', tx.select<{ id: string }>('SELECT id FROM calendar_events WHERE case_id = ? AND deleted_at IS NULL', [caseId]));
      return children;
    });

    let chunkCount = own;
    for (const child of pendingChildren) {
      try {
        const result = await this.syncSourceInternal(child.type, child.id);
        chunkCount += result.chunkCount;
      } catch (error) {
        void this.logFailure(child.type, child.id, error);
      }
    }
    return { status: 'indexed', chunkCount };
  }

  private async syncSourceInternal(sourceType: SearchSourceType, sourceId: string): Promise<SourceSyncResult> {
    const loaded = await this.extractSource(sourceType, sourceId);
    if (!loaded.active) {
      await this.removeSource(sourceType, sourceId);
      return { status: 'removed', chunkCount: 0 };
    }
    return { status: 'indexed', chunkCount: await this.writeLoadedSource(sourceType, sourceId, loaded) };
  }

  private async removeSource(sourceType: SearchSourceType, sourceId: string): Promise<void> {
    await this.database.transaction((tx) => {
      if (sourceType === 'case') {
        tx.run('DELETE FROM search_chunks WHERE source_type = ? AND source_id = ? OR case_id = ?', [sourceType, sourceId, sourceId]);
        tx.run('DELETE FROM search_index_state WHERE source_type = ? AND source_id = ? OR case_id = ?', [sourceType, sourceId, sourceId]);
        return;
      }
      tx.run('DELETE FROM search_chunks WHERE source_type = ? AND source_id = ?', [sourceType, sourceId]);
      tx.run('DELETE FROM search_index_state WHERE source_type = ? AND source_id = ?', [sourceType, sourceId]);
    });
  }

  private async writeLoadedSource(sourceType: SearchSourceType, sourceId: string, loaded: LoadedSource): Promise<number> {
    const text = loaded.sections.filter((section) => section.trim().length > 0).join('\n\n').trim() || loaded.title || '未命名';
    const chunks = splitTextIntoChunks(text);
    const contentHash = createHash('sha256').update(text, 'utf8').digest('hex');
    const indexedAt = new Date().toISOString();
    await this.database.transaction((tx) => {
      tx.run('DELETE FROM search_chunks WHERE source_type = ? AND source_id = ?', [sourceType, sourceId]);
      for (const chunk of chunks) {
        tx.run(
          `INSERT INTO search_chunks (id, source_type, source_id, case_id, source_title, chunk_index, locator, text, char_start, char_end, indexed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [randomUUID(), sourceType, sourceId, loaded.caseId, loaded.title || '未命名', chunk.index, chunk.locator, chunk.text, chunk.charStart, chunk.charEnd, indexedAt]
        );
      }
      tx.run(
        `INSERT OR REPLACE INTO search_index_state (source_type, source_id, case_id, source_title, source_updated_at, content_hash, chunk_count, indexed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [sourceType, sourceId, loaded.caseId, loaded.title || '未命名', loaded.updatedAt, contentHash, chunks.length, indexedAt]
      );
    });
    return chunks.length;
  }

  private async extractSource(sourceType: SearchSourceType, sourceId: string): Promise<LoadedSource> {
    const base = await this.database.read((tx) => this.loadSourceBase(tx, sourceType, sourceId));
    if (!base.active || base.fileRefs.length === 0 || !this.files) return base;

    const extraSections: string[] = [];
    let totalBytes = 0;
    for (const ref of base.fileRefs) {
      if (!isReadableTextFile(ref.originalFileName, ref.fileSize)) continue;
      if (totalBytes + ref.fileSize > MAX_EVIDENCE_TEXT_BYTES) continue;
      try {
        const buffer = await this.files.read(ref.storageKey);
        if (buffer.length !== ref.fileSize) continue;
        totalBytes += buffer.length;
        const content = buffer.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
        if (content) extraSections.push(`${ref.label}\n${content}`);
      } catch {
        // 附件暂时缺失时仍保留元数据索引，待文件恢复后由重建索引补回正文。
      }
    }
    return { ...base, sections: [...base.sections, ...extraSections] };
  }

  private loadSourceBase(tx: DatabaseTransaction, sourceType: SearchSourceType, sourceId: string): LoadedSource {
    switch (sourceType) {
      case 'case': {
        const row = tx.select<Row>('SELECT * FROM cases WHERE id = ?', [sourceId])[0];
        if (!row || hasValue(row, 'deleted_at') || hasValue(row, 'archived_at')) return inactive(sourceId);
        const title = getText(row, 'case_name') || '未命名案件';
        const clientName = tx.select<{ name: string }>(
          `SELECT cl.name FROM case_clients cc INNER JOIN clients cl ON cl.id = cc.client_id
           WHERE cc.case_id = ? AND cc.is_primary = 1 AND cl.deleted_at IS NULL LIMIT 1`,
          [sourceId]
        )[0]?.name ?? null;
        const lines = compact([
          `案件：${title}`,
          line('案号', getText(row, 'case_number')),
          line('案件类型', getText(row, 'case_type')),
          line('状态', getText(row, 'status')),
          line('受理法院', getText(row, 'court')),
          line('承办法官', getText(row, 'judge')),
          line('立案日期', getText(row, 'filing_date')),
          line('开庭日期', getText(row, 'hearing_date')),
          line('涉案金额', valueText(row, 'amount')),
          line('委托人', clientName),
          line('案件描述', getText(row, 'description')),
          line('备注', getText(row, 'notes'))
        ]);
        return active(sourceId, title, getText(row, 'updated_at'), [lines.join('\n')]);
      }
      case 'client': {
        const row = tx.select<Row>('SELECT * FROM clients WHERE id = ?', [sourceId])[0];
        if (!row || hasValue(row, 'deleted_at') || hasValue(row, 'archived_at')) return inactive();
        const title = getText(row, 'name') || '未命名客户';
        const linkedCases = tx.select<{ case_name: string }>(
          `SELECT c.case_name FROM case_clients cc INNER JOIN cases c ON c.id = cc.case_id
           WHERE cc.client_id = ? AND c.deleted_at IS NULL AND c.archived_at IS NULL ORDER BY c.case_name`,
          [sourceId]
        ).map((item) => item.case_name);
        const lines = compact([
          `客户：${title}`,
          line('客户类型', getText(row, 'client_type')),
          line('电话', getText(row, 'phone')),
          line('邮箱', getText(row, 'email')),
          line('地址', getText(row, 'address')),
          line('备注', getText(row, 'notes')),
          linkedCases.length > 0 ? `关联案件：${linkedCases.join('、')}` : null
        ]);
        return active(null, title, getText(row, 'updated_at'), [lines.join('\n')]);
      }
      case 'document': {
        const row = tx.select<Row>(
          'SELECT d.*, c.case_name AS case_name FROM documents d INNER JOIN cases c ON c.id = d.case_id WHERE d.id = ?',
          [sourceId]
        )[0];
        if (!row || hasValue(row, 'deleted_at') || hasValue(row, 'archived_at') || getText(row, 'status') === '已归档') return inactive();
        const caseId = getText(row, 'case_id');
        if (!this.isCaseActive(tx, caseId)) return inactive(caseId);
        const title = getText(row, 'title') || '未命名文书';
        const lines = compact([
          `文书：${title}`,
          line('所属案件', getText(row, 'case_name')),
          line('文书类型', getText(row, 'document_type')),
          line('文书日期', getText(row, 'document_date')),
          line('状态', getText(row, 'status')),
          line('描述', getText(row, 'description')),
          line('备注', getText(row, 'notes')),
          line('原文件名', getText(row, 'original_file_name'))
        ]);
        const refs: FileRef[] = [{
          label: `原文内容（${getText(row, 'original_file_name')}）：`,
          storageKey: getText(row, 'storage_key'),
          originalFileName: getText(row, 'original_file_name'),
          fileSize: numberValue(row, 'file_size')
        }];
        return active(caseId, title, getText(row, 'updated_at'), [lines.join('\n')], refs);
      }
      case 'evidence': {
        const row = tx.select<Row>(
          'SELECT e.*, c.case_name AS case_name FROM evidence e INNER JOIN cases c ON c.id = e.case_id WHERE e.id = ?',
          [sourceId]
        )[0];
        if (!row || hasValue(row, 'deleted_at') || hasValue(row, 'archived_at') || getText(row, 'status') === '已归档') return inactive();
        const caseId = getText(row, 'case_id');
        if (!this.isCaseActive(tx, caseId)) return inactive(caseId);
        const title = getText(row, 'title') || '未命名证据';
        const lines = compact([
          `证据：${title}`,
          line('所属案件', getText(row, 'case_name')),
          line('证据类型', getText(row, 'evidence_type')),
          line('来源', getText(row, 'source')),
          line('取得日期', getText(row, 'obtained_date')),
          line('状态', getText(row, 'status')),
          line('真实性', getText(row, 'authenticity_status')),
          line('关联性', getText(row, 'relevance_status')),
          line('合法性', getText(row, 'admissibility_status')),
          line('描述', getText(row, 'description')),
          line('备注', getText(row, 'notes'))
        ]);
        const refs = tx.select<Row>(
          'SELECT storage_key, original_file_name, file_size FROM evidence_files WHERE evidence_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC',
          [sourceId]
        ).map((file) => ({
          label: `附件《${getText(file, 'original_file_name')}》：`,
          storageKey: getText(file, 'storage_key'),
          originalFileName: getText(file, 'original_file_name'),
          fileSize: numberValue(file, 'file_size')
        }));
        return active(caseId, title, getText(row, 'updated_at'), [lines.join('\n')], refs);
      }
      case 'issue': {
        const row = tx.select<Row>(
          'SELECT i.*, c.case_name AS case_name FROM issues i INNER JOIN cases c ON c.id = i.case_id WHERE i.id = ?',
          [sourceId]
        )[0];
        if (!row || hasValue(row, 'deleted_at') || hasValue(row, 'archived_at') || getText(row, 'status') === '已归档') return inactive();
        const caseId = getText(row, 'case_id');
        if (!this.isCaseActive(tx, caseId)) return inactive(caseId);
        const title = getText(row, 'title') || '未命名争议焦点';
        const links = tx.select<Row>(
          `SELECT e.title AS evidence_title, ie.relation_type, ie.strength, ie.proof_description, ie.notes
           FROM issue_evidence ie INNER JOIN evidence e ON e.id = ie.evidence_id
           WHERE ie.issue_id = ? AND e.deleted_at IS NULL AND e.archived_at IS NULL ORDER BY e.title`,
          [sourceId]
        ).map((link) => compact([
          getText(link, 'evidence_title'),
          line('关系', getText(link, 'relation_type')),
          line('证明力', getText(link, 'strength')),
          line('证明说明', getText(link, 'proof_description')),
          line('备注', getText(link, 'notes'))
        ]).join('；')).filter(Boolean);
        const lines = compact([
          `争议焦点：${title}`,
          line('所属案件', getText(row, 'case_name')),
          line('状态', getText(row, 'status')),
          line('优先级', getText(row, 'priority')),
          line('描述', getText(row, 'description')),
          line('备注', getText(row, 'notes')),
          links.length > 0 ? `关联证据：\n${links.join('\n')}` : null
        ]);
        return active(caseId, title, getText(row, 'updated_at'), [lines.join('\n')]);
      }
      case 'task': {
        const row = tx.select<Row>(
          'SELECT t.*, c.case_name AS case_name FROM tasks t LEFT JOIN cases c ON c.id = t.case_id WHERE t.id = ?',
          [sourceId]
        )[0];
        if (!row || hasValue(row, 'deleted_at') || hasValue(row, 'archived_at') || getText(row, 'status') === '已归档') return inactive();
        const caseId = optionalText(row, 'case_id');
        if (caseId && !this.isCaseActive(tx, caseId)) return inactive(caseId);
        const title = getText(row, 'title') || '未命名任务';
        const lines = compact([
          `任务：${title}`,
          line('所属案件', getText(row, 'case_name')),
          line('状态', getText(row, 'status')),
          line('优先级', getText(row, 'priority')),
          line('截止日期', getText(row, 'due_date')),
          line('描述', getText(row, 'description')),
          line('备注', getText(row, 'notes'))
        ]);
        return active(caseId, title, getText(row, 'updated_at'), [lines.join('\n')]);
      }
      case 'calendar_event': {
        const row = tx.select<Row>(
          'SELECT e.*, c.case_name AS case_name FROM calendar_events e LEFT JOIN cases c ON c.id = e.case_id WHERE e.id = ?',
          [sourceId]
        )[0];
        if (!row || hasValue(row, 'deleted_at')) return inactive();
        const caseId = optionalText(row, 'case_id');
        if (caseId && !this.isCaseActive(tx, caseId)) return inactive(caseId);
        const title = getText(row, 'title') || '未命名日程';
        const lines = compact([
          `日程：${title}`,
          line('所属案件', getText(row, 'case_name')),
          line('类型', getText(row, 'event_type')),
          line('开始时间', getText(row, 'start_at')),
          line('结束时间', getText(row, 'end_at')),
          line('备注', getText(row, 'notes'))
        ]);
        return active(caseId, title, getText(row, 'updated_at'), [lines.join('\n')]);
      }
    }
  }

  private isCaseActive(tx: DatabaseTransaction, caseId: string): boolean {
    return Boolean(tx.select<{ id: string }>(
      'SELECT id FROM cases WHERE id = ? AND deleted_at IS NULL AND archived_at IS NULL',
      [caseId]
    )[0]);
  }

  private async logFailure(sourceType: SearchSourceType, sourceId: string, error: unknown): Promise<void> {
    await this.logger?.write(
      'error',
      'search_index_source_failed',
      `${sourceType}:${sourceId}:${error instanceof Error ? error.message : 'unknown_error'}`
    );
  }
}

function emptySummary(): SearchIndexSummary {
  return { processed: 0, indexed: 0, removed: 0, skipped: 0, failed: 0, chunkCount: 0 };
}

function accumulate(summary: SearchIndexSummary, result: SourceSyncResult): void {
  if (result.status === 'indexed') summary.indexed += 1;
  else if (result.status === 'removed') summary.removed += 1;
  else summary.skipped += 1;
  summary.chunkCount += result.chunkCount;
}

function isSourceType(value: string): value is SearchSourceType {
  return (SOURCE_TYPES as readonly string[]).includes(value);
}

function isReadableTextFile(fileName: string, fileSize: number): boolean {
  return fileName.toLowerCase().endsWith('.txt') && fileSize >= 0 && fileSize <= MAX_TEXT_FILE_SIZE;
}

function line(label: string, value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? `${label}：${text}` : null;
}

function compact(lines: Array<string | null>): string[] {
  return lines.filter((item): item is string => Boolean(item));
}

function active(caseId: string | null, title: string, updatedAt: string, sections: string[], fileRefs: FileRef[] = []): LoadedSource {
  return { active: true, caseId, title, updatedAt, sections, fileRefs };
}

function inactive(caseId: string | null = null): LoadedSource {
  return { active: false, caseId, title: '', updatedAt: '', sections: [], fileRefs: [] };
}

function getText(row: Row, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function optionalText(row: Row, key: string): string | null {
  const value = getText(row, key).trim();
  return value ? value : null;
}

function valueText(row: Row, key: string): string {
  return getText(row, key);
}

function numberValue(row: Row, key: string): number {
  const value = row[key];
  return typeof value === 'number' ? value : Number(value ?? 0);
}

function hasValue(row: Row, key: string): boolean {
  const value = row[key];
  return value !== null && value !== undefined && value !== '';
}

function upsertMetadata(tx: DatabaseTransaction, key: string, value: string, now: string): void {
  tx.run(
    `INSERT INTO app_metadata (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, now]
  );
}