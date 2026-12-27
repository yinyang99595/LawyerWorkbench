import type { CaseMemoryEntry } from '../../shared/ui-preferences';
import type { CaseDetailTab } from '../cases/case-detail';

export const CASE_TAB_LABELS: Record<CaseDetailTab, string> = {
  overview: '概览',
  documents: '文书',
  evidence: '证据',
  issues: '争议焦点',
  matrix: '证据矩阵',
  tasks: '任务'
};

export interface VisitResumeRecord {
  kind: 'document' | 'evidence' | 'task';
  id: string;
  /** 从当前工作区读取的名称；null 表示记录已不存在。 */
  title: string | null;
}

export interface VisitResumeInfo {
  tab: CaseDetailTab;
  tabLabel: string;
  record?: VisitResumeRecord;
  /** 读取名称时遇到临时错误（网络/权限类），入口保留，点击时再次尝试。 */
  unresolved?: boolean;
}

function recordMatchesTab(record: { kind: string }, tab: CaseDetailTab): boolean {
  return (record.kind === 'document' && tab === 'documents') || (record.kind === 'evidence' && tab === 'evidence') || (record.kind === 'task' && tab === 'tasks');
}

/** 把首页「最近访问」的案件条目解析成可直接点击的续办入口。 */
export async function resolveVisitResume(caseId: string, memory: CaseMemoryEntry | undefined): Promise<VisitResumeInfo | null> {
  if (!memory) return null;
  const tab = memory.tab;
  const info: VisitResumeInfo = { tab, tabLabel: CASE_TAB_LABELS[tab] };
  const record = memory.record;
  if (!record || !recordMatchesTab(record, tab)) return info;
  const api = window.lawyerWorkbench;
  try {
    let title: string | null = null;
    if (record.kind === 'document') {
      const doc = await api.documents.get(record.id);
      title = doc && !doc.deletedAt && doc.caseId === caseId ? doc.title : null;
    } else if (record.kind === 'evidence') {
      const result = await api.evidence.list({ caseId, targetId: record.id, limit: 10, offset: 0 }) as { items?: Array<{ id: string; title: string }> };
      title = result.items?.find(item => item.id === record.id)?.title ?? null;
    } else {
      const task = await api.tasks.get(record.id);
      title = task && !task.deletedAt && task.caseId === caseId ? task.title : null;
    }
    info.record = { kind: record.kind, id: record.id, title };
  } catch {
    info.record = { kind: record.kind, id: record.id, title: null };
    info.unresolved = true;
  }
  return info;
}