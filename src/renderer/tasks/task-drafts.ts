import type { TaskDraftRecord } from '../../shared/task-drafts';

/** 快捷记录草稿槽位：同一时间只有一份未提交的来电记录草稿。 */
export const QUICK_RECORD_DRAFT_KEY = 'quick';

export function shortCaseName(caseName: string): string {
  return caseName.split(' · ')[0]?.trim() || caseName;
}

export function followUpDraftKey(caseId: string, kind: 'document' | 'evidence', id: string): string {
  return `follow:${caseId}:${kind}:${id}`;
}

export function caseTasksDraftKey(caseId: string): string {
  return `case-tasks:${caseId}`;
}

function draftsApi() {
  return window.lawyerWorkbench?.taskDrafts;
}

export async function readTaskDraft(key: string): Promise<TaskDraftRecord | undefined> {
  const api = draftsApi();
  if (!api?.get) return undefined;
  return (await api.get({ key })) ?? undefined;
}

export async function writeTaskDraft(draft: { key: string; id?: string | null; title: string; caseId?: string | null; dueDate?: string | null }): Promise<TaskDraftRecord> {
  const api = draftsApi();
  if (!api?.save) throw new Error('当前页面未连接本地草稿服务。');
  return api.save({
    key: draft.key,
    id: draft.id ?? null,
    title: draft.title,
    caseId: draft.caseId ?? null,
    dueDate: draft.dueDate ?? null
  });
}

export async function removeTaskDraft(key: string, id?: string | null): Promise<void> {
  const api = draftsApi();
  if (!api?.remove) return;
  await api.remove({ key, id: id ?? null });
}