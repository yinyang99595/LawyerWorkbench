import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseService, DatabaseTransaction, SqlParameter } from '../database/database-connection';
import {
  taskDraftGetSchema,
  taskDraftRemoveSchema,
  taskDraftSaveSchema,
  type TaskDraftGetInput,
  type TaskDraftRecord,
  type TaskDraftRemoveInput,
  type TaskDraftSaveInput
} from '../../shared/task-drafts';
import type { UiPreferencesStore } from '../storage/ui-preferences-store';

type Row = Record<string, SqlParameter>;

export class TaskDraftService {
  private migration: Promise<void> | undefined;

  public constructor(private readonly database: DatabaseService, private readonly uiPrefs: UiPreferencesStore) {}

  /**
   * 将 0.2.6 之前保存在界面偏好中的草稿迁入工作区数据库。
   * 同一草稿键使用确定性 UUID，重复运行只忽略已存在记录，不会重复生成。
   */
  public async ensureLegacyMigrated(): Promise<void> {
    if (!this.migration) {
      this.migration = this.migrateLegacy().catch((error) => {
        this.migration = undefined;
        throw error;
      });
    }
    return this.migration;
  }

  public async get(raw: TaskDraftGetInput): Promise<TaskDraftRecord | null> {
    const { key } = taskDraftGetSchema.parse(raw);
    await this.ensureLegacyMigrated();
    return this.database.read((tx) => {
      const row = tx.select<Row>('SELECT key, id, title, case_id, due_date, updated_at FROM task_drafts WHERE key = ?', [key])[0];
      return row ? toRecord(row) : null;
    });
  }

  public async list(): Promise<TaskDraftRecord[]> {
    await this.ensureLegacyMigrated();
    return this.database.read((tx) => tx
      .select<Row>('SELECT key, id, title, case_id, due_date, updated_at FROM task_drafts ORDER BY updated_at DESC, key ASC')
      .map(toRecord));
  }

  public async save(raw: TaskDraftSaveInput): Promise<TaskDraftRecord> {
    const input = taskDraftSaveSchema.parse(raw);
    await this.ensureLegacyMigrated();
    const now = new Date().toISOString();
    return this.database.transaction((tx) => {
      const existing = tx.select<Row>('SELECT id FROM task_drafts WHERE key = ?', [input.key])[0];
      const id = existing?.id as string | undefined ?? input.id ?? randomUUID();
      if (existing) {
        tx.run('UPDATE task_drafts SET title = ?, case_id = ?, due_date = ?, updated_at = ? WHERE key = ?', [input.title, input.caseId, input.dueDate, now, input.key]);
      } else {
        tx.run('INSERT INTO task_drafts (key, id, title, case_id, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [input.key, id, input.title, input.caseId, input.dueDate, now, now]);
      }
      return { key: input.key, id, title: input.title, caseId: input.caseId, dueDate: input.dueDate, updatedAt: now };
    });
  }

  public async remove(raw: TaskDraftRemoveInput): Promise<void> {
    const input = taskDraftRemoveSchema.parse(raw);
    await this.ensureLegacyMigrated();
    await this.database.transaction((tx) => {
      if (input.id) tx.run('DELETE FROM task_drafts WHERE key = ? AND id = ?', [input.key, input.id]);
      else tx.run('DELETE FROM task_drafts WHERE key = ?', [input.key]);
    });
  }

  private async migrateLegacy(): Promise<void> {
    const preferences = await this.uiPrefs.get();
    const entries = Object.entries(preferences.taskDrafts ?? {});
    if (entries.length === 0) return;
    const now = new Date().toISOString();
    await this.database.transaction((tx) => {
      for (const [key, draft] of entries) {
        if (!draft.title.trim()) continue;
        insertLegacyDraft(tx, key, legacyDraftId(key), draft.title, draft.caseId ?? null, draft.dueDate ?? null, draft.updatedAt, now);
      }
    });
    // 先提交数据库迁移，再清理旧位置；即使这里中断，下次也会按确定性 ID 幂等重试。
    const cleared = Object.fromEntries(entries.map(([key]) => [key, null]));
    await this.uiPrefs.update({ taskDrafts: cleared }).catch(() => undefined);
  }
}

export function legacyDraftId(key: string): string {
  const digest = createHash('sha256').update(`personal-lawyer-workbench:task-draft:v1:${key}`).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function insertLegacyDraft(tx: DatabaseTransaction, key: string, id: string, title: string, caseId: string | null, dueDate: string | null, updatedAt: string, now: string): void {
  tx.run(
    'INSERT OR IGNORE INTO task_drafts (key, id, title, case_id, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [key, id, title, caseId, dueDate, updatedAt || now, updatedAt || now]
  );
}

function toRecord(row: Row): TaskDraftRecord {
  return {
    key: row.key as string,
    id: row.id as string,
    title: row.title as string,
    caseId: (row.case_id as string | null) ?? null,
    dueDate: (row.due_date as string | null) ?? null,
    updatedAt: row.updated_at as string
  };
}