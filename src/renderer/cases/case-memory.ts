import type { CaseMemoryEntry, CaseMemoryRecord } from '../../shared/ui-preferences';

let queue: Promise<unknown> = Promise.resolve();

/**
 * 串行化的案件记忆写入：详情页页签/滚动、阅读器位置、主动打开的记录都通过这里落盘，
 * 避免多个读取-修改-写入同时进行时互相覆盖。
 */
export function enqueueCaseMemoryUpdate(caseId: string, mutate: (existing: CaseMemoryEntry | undefined) => CaseMemoryEntry | undefined): Promise<void> {
  const run = async (): Promise<void> => {
    const api = window.lawyerWorkbench?.uiPrefs;
    if (!api?.get || !api?.update) return;
    const prefs = await api.get();
    const existing = prefs.caseMemory[caseId];
    const next = mutate(existing);
    if (!next) return;
    await api.update({ caseMemory: { [caseId]: next } });
  };
  queue = queue.then(run, run).catch(() => undefined);
  return queue as Promise<void>;
}

/** 主动打开某条记录：写入 record，并保持当前页签与滚动位置。 */
export function memoryWithRecord(existing: CaseMemoryEntry | undefined, tab: CaseMemoryEntry['tab'], record: CaseMemoryRecord, scrollY?: number): CaseMemoryEntry {
  const next: CaseMemoryEntry = { ...(existing ?? { tab }), tab, record, updatedAt: new Date().toISOString() };
  if (typeof scrollY === 'number') next.scrollY = Math.max(0, Math.round(scrollY));
  return next;
}

/** 续办目标已不存在：清掉记录本身与阅读器标记，保留页签。 */
export function memoryWithoutRecord(existing: CaseMemoryEntry): CaseMemoryEntry {
  const next: CaseMemoryEntry = { ...existing, updatedAt: new Date().toISOString() };
  delete next.record;
  delete next.readerOpen;
  return next;
}

export function recordMatchesTab(record: CaseMemoryRecord | undefined, tab: CaseMemoryEntry['tab']): boolean {
  if (!record) return false;
  return (record.kind === 'document' && tab === 'documents') || (record.kind === 'evidence' && tab === 'evidence') || (record.kind === 'task' && tab === 'tasks');
}