import { useCallback, useEffect, useRef, useState } from 'react';
import type { TaskDraftRecord } from '../../shared/task-drafts';
import { useUnsavedChangesNavigation } from '../components/unsaved-changes-guard';
import { readTaskDraft, removeTaskDraft, writeTaskDraft } from './task-drafts';

export interface DraftFields {
  title: string;
  caseId?: string | null;
  dueDate?: string | null;
}

export type DraftSaveStatus = 'idle' | 'pending' | 'saved' | 'error';

interface UseTaskDraftResult {
  /** 是否已完成该 key 的草稿读取（未完成前不应让输入覆盖已存草稿）。 */
  hydrated: boolean;
  status: DraftSaveStatus;
  /** 存储里确实存在一份未提交草稿。 */
  hasStored: boolean;
  scheduleSave(fields: DraftFields): void;
  /** 立即写入待保存内容并等待落盘，返回带稳定标识的草稿。 */
  flush(): Promise<TaskDraftRecord | null>;
  /** 正式任务创建成功（serverConsumed=true）或用户主动舍弃后清理本地状态。 */
  clearSaved(serverConsumed?: boolean): Promise<void>;
}

/**
 * 本地任务草稿：保存在工作区数据库，按 key 隔离；写入前不改动界面偏好。
 * 窗口关闭时由 UnsavedChangesProvider 等待 flush 完成后再放行。
 */
export function useTaskDraft(key: string | null, onRestore: (draft: TaskDraftRecord) => void): UseTaskDraftResult {
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [status, setStatus] = useState<DraftSaveStatus>('idle');
  const [hasStored, setHasStored] = useState(false);
  const keyRef = useRef(key);
  keyRef.current = key;
  const draftId = useRef<string | null>(null);
  const lastSaved = useRef<TaskDraftRecord | null>(null);
  const pending = useRef<{ key: string; fields: DraftFields } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const seq = useRef(0);
  const generation = useRef(0);
  const restoreRef = useRef(onRestore);
  restoreRef.current = onRestore;
  const { registerCloseFlush } = useUnsavedChangesNavigation();

  useEffect(() => {
    const currentGeneration = ++generation.current;
    if (timer.current) { clearTimeout(timer.current); timer.current = undefined; }
    pending.current = null;
    draftId.current = null;
    lastSaved.current = null;
    seq.current++;
    setStatus('idle');
    setHasStored(false);
    setHydratedKey(null);
    if (!key) return undefined;
    let active = true;
    void readTaskDraft(key).then((draft) => {
      if (!active || generation.current !== currentGeneration) return;
      if (draft) {
        if (!draftId.current) draftId.current = draft.id;
        lastSaved.current = draft;
        restoreRef.current(draft);
        setHasStored(true);
      }
      setHydratedKey(key);
    }).catch(() => { if (active && generation.current === currentGeneration) setHydratedKey(key); });
    return () => { active = false; };
  }, [key]);

  const persist = useCallback((item: { key: string; fields: DraftFields }): Promise<TaskDraftRecord | null> => {
    const run = queue.current.then(async () => {
      const mySeq = ++seq.current;
      if (keyRef.current === item.key) setStatus('pending');
      try {
        if (!item.fields.title.trim()) {
          await removeTaskDraft(item.key, draftId.current);
          if (keyRef.current === item.key) {
            draftId.current = null;
            lastSaved.current = null;
            setHasStored(false);
            if (seq.current === mySeq) setStatus('saved');
          }
          return null;
        }
        const record = await writeTaskDraft({
          key: item.key,
          id: draftId.current,
          title: item.fields.title,
          caseId: item.fields.caseId ?? null,
          dueDate: item.fields.dueDate ?? null
        });
        if (keyRef.current === item.key) {
          draftId.current = record.id;
          lastSaved.current = record;
          setHasStored(true);
          if (seq.current === mySeq) setStatus('saved');
        }
        return record;
      } catch (error) {
        if (keyRef.current === item.key && seq.current === mySeq) setStatus('error');
        throw error;
      }
    });
    queue.current = run.then(() => undefined, () => undefined);
    return run;
  }, []);

  const flush = useCallback(async (): Promise<TaskDraftRecord | null> => {
    if (!key) return null;
    if (timer.current) { clearTimeout(timer.current); timer.current = undefined; }
    const item = pending.current;
    pending.current = null;
    if (item) return persist(item);
    await queue.current;
    return lastSaved.current && lastSaved.current.key === key ? lastSaved.current : null;
  }, [key, persist]);

  const scheduleSave = useCallback((fields: DraftFields) => {
    if (!key) return;
    pending.current = { key, fields };
    setStatus('pending');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      const item = pending.current;
      pending.current = null;
      if (item) void persist(item).catch(() => undefined);
    }, 450);
  }, [key, persist]);

  const clearSaved = useCallback(async (serverConsumed = false): Promise<void> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = undefined; }
    pending.current = null;
    seq.current++;
    const currentGeneration = generation.current;
    const targetKey = key;
    const oldId = draftId.current;
    if (!serverConsumed && targetKey) {
      const run = queue.current.then(async () => { await removeTaskDraft(targetKey, oldId); });
      queue.current = run.then(() => undefined, () => undefined);
      await run.catch(() => undefined);
    } else {
      await queue.current.catch(() => undefined);
    }
    if (generation.current === currentGeneration && keyRef.current === targetKey) {
      draftId.current = null;
      lastSaved.current = null;
      setStatus('idle');
      setHasStored(false);
    }
  }, [key]);

  useEffect(() => registerCloseFlush(async () => { await flush(); }), [flush, registerCloseFlush]);

  // 卸载（收起输入层、切换案件）时把尚未落盘的输入立即写入，用户无需先处理草稿。
  useEffect(() => () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = undefined; }
    const item = pending.current;
    pending.current = null;
    if (item) void persist(item).catch(() => undefined);
  }, [persist]);

  return { hydrated: key !== null && hydratedKey === key, status, hasStored, scheduleSave, flush, clearSaved };
}