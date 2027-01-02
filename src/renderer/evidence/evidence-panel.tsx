import { FileActions } from '../components/file-actions';
import { IconTooltipButton } from '../components/icon-tooltip';
import { useDirtyRegistration, useDirtySnapshot } from '../components/unsaved-changes-guard';
import { usePageState } from '../components/page-state';
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Archive, FileUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { EVIDENCE_STATUSES, EVIDENCE_TYPES, type EvidenceRecord } from '../../shared/evidence';
import type { TaskRecord } from '../../shared/tasks';
import { DangerousActionConfirmation } from '../components/dangerous-action-confirmation';
import { AsyncActionFeedback, useAsyncAction } from '../components/use-async-action';
import { CustomSelect } from '../components/custom-select';
import { FollowUpComposer } from '../tasks/follow-up-composer';

interface EvidencePanelProps {
  caseId: string;
  targetId?: string;
  onRecordOpened?: (kind: 'document' | 'evidence' | 'task', id: string) => void;
  onRecordMissing?: () => void;
  onOpenTask?: (taskId: string) => void;
}

export function EvidencePanel({ caseId, targetId, onRecordOpened, onRecordMissing, onOpenTask }: EvidencePanelProps): ReactElement {
  const [items, setItems] = useState<EvidenceRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [targetMissing, setTargetMissing] = useState(false);
  const [title, setTitle] = useState('');
  const [type, setType] = useState('书证');
  const [query, setQuery] = usePageState('evidence.query.' + caseId, '');
  const [filterType, setFilterType] = usePageState('evidence.filterType.' + caseId, '');
  const [filterStatus, setFilterStatus] = usePageState('evidence.filterStatus.' + caseId, '');
  const [page, setPage] = usePageState('evidence.page.' + caseId, 0);
  const [selected, setSelected] = useState<EvidenceRecord>();
  const [deleted, setDeleted] = useState<EvidenceRecord[]>([]);
  const [pendingDelete, setPendingDelete] = useState<EvidenceRecord>();
  const callbacks = useRef({ onRecordOpened, onRecordMissing });
  callbacks.current = { onRecordOpened, onRecordMissing };
  const resolvedTarget = useRef<string | null>(null);
  const { dirty, markClean, restoreBaseline } = useDirtySnapshot({ title, type });
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();
  const load = useCallback(async () => {
    const api = window.lawyerWorkbench.evidence;
    const result = await api.list({ caseId, query, evidenceType: filterType || undefined, status: filterStatus || undefined, limit: 10, offset: page * 10 });
    let rows = (result as { items: EvidenceRecord[] }).items;
    if (targetId) {
      let target = rows.find(item => item.id === targetId);
      if (!target) {
        const single = await api.list({ caseId, targetId, limit: 10, offset: 0 });
        const extra = (single as { items: EvidenceRecord[] }).items.find(item => item.id === targetId);
        if (extra) { target = extra; rows = [extra, ...rows]; }
      }
      const stamp = `${caseId}:${targetId}`;
      if (target) {
        if (resolvedTarget.current !== stamp) { resolvedTarget.current = stamp; callbacks.current.onRecordOpened?.('evidence', targetId); }
        setTargetMissing(false);
      } else if (resolvedTarget.current !== stamp) {
        resolvedTarget.current = stamp;
        setTargetMissing(true);
        callbacks.current.onRecordMissing?.();
      }
    }
    setItems(rows);
    setLoaded(true);
    setSelected(current => rows.find(item => item.id === (targetId ?? current?.id)));
  }, [targetId, caseId, filterStatus, filterType, page, query]);
  useEffect(() => { void load().catch(() => showFeedback({ kind: 'error', message: '证据列表加载失败，请稍后重新加载。' })); }, [load, showFeedback]);
  useDirtyRegistration({ id: 'evidence-entry', dirty, saving: isWorking('evidence:create'), onDiscard: () => {
    const baseline = restoreBaseline(); setTitle(baseline.title); setType(baseline.type);
  } });
  const create = () => {
    void run({ actionKey: 'evidence:create', execute: async () => { await window.lawyerWorkbench.evidence.create({ caseId, title, evidenceType: type, source: null, description: null, obtainedDate: null, status: '待整理', authenticityStatus: '未审查', relevanceStatus: '未评价', admissibilityStatus: '未评价', notes: null }); }, refresh: load, successMessage: '证据已保存。', failureMessage: '证据保存失败，请稍后重试。', onMutationSuccess: () => { setTitle(''); markClean({ title: '', type }); } });
  };
  const archive = (item: EvidenceRecord, enabled: boolean) => {
    const actionKey = `evidence:${enabled ? 'archive' : 'unarchive'}:${item.id}`;
    void run({ actionKey, execute: async () => { await (enabled ? window.lawyerWorkbench.evidence.archive(item.id) : window.lawyerWorkbench.evidence.unarchive(item.id)); }, refresh: load, successMessage: enabled ? '证据已归档。' : '证据已取消归档。', failureMessage: enabled ? '证据归档失败，请稍后重试。' : '取消归档失败，请稍后重试。' });
  };
  const selectRow = (item: EvidenceRecord) => {
    setSelected(item);
    callbacks.current.onRecordOpened?.('evidence', item.id);
  };
  return <section className="detail-section">
    <div className="section-title"><h2>证据</h2></div>
    <AsyncActionFeedback feedback={feedback} isWorking={isWorking} />
    {targetMissing && loaded && <p className="resume-notice" role="status">上次查看的证据已移除或不存在，已回到本案证据列表。</p>}
    <div className="document-upload-form">
      <input aria-label="搜索证据" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="搜索证据或来源" />
      <CustomSelect aria-label="证据类型筛选" value={filterType} options={[{ value: '', label: '全部类型' }, ...EVIDENCE_TYPES]} onChange={(value) => { setFilterType(value); setPage(0); }} />
      <CustomSelect aria-label="证据状态筛选" value={filterStatus} options={[{ value: '', label: '全部状态' }, ...EVIDENCE_STATUSES]} onChange={(value) => { setFilterStatus(value); setPage(0); }} />
    </div>
    <div className="document-upload-form">
      <input aria-label="证据名称" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="证据名称" />
      <CustomSelect aria-label="证据类型" value={type} options={EVIDENCE_TYPES} onChange={setType} />
      <button className="primary-button" disabled={isWorking('evidence:create')} data-save onClick={create}><Plus size={16} />{isWorking('evidence:create') ? '正在保存…' : '新建证据'}</button>
    </div>
    {items.length === 0 ? <p className="subtle-empty">暂无证据</p> : <div className="document-list">
      {items.map((item) => {
        const archiveKey = `evidence:${item.archivedAt ? 'unarchive' : 'archive'}:${item.id}`;
        return <div className={`document-row${item.id === targetId ? ' flash' : ''}`} key={item.id} data-evidence-id={item.id}>
          <button className="dashboard-case-row evidence-row-main" onClick={() => selectRow(item)}>
            <span><strong>{item.title}</strong><small>{item.evidenceType} · {item.source ?? '未填写来源'} · 人工评价</small></span>
            <span>{item.status}</span>
          </button>
          <div>
            {item.archivedAt ? <IconTooltipButton className="icon-button" label="取消归档" disabled={isWorking(archiveKey)} onClick={() => archive(item, false)}><RotateCcw size={16} /></IconTooltipButton> : <IconTooltipButton className="icon-button" label="归档" disabled={isWorking(archiveKey)} onClick={() => archive(item, true)}><Archive size={16} /></IconTooltipButton>}
            <IconTooltipButton className="icon-button" label="删除证据" onClick={() => setPendingDelete(item)}><Trash2 size={16} /></IconTooltipButton>
          </div>
        </div>;
      })}
    </div>}
    {items.length === 10 && <button className="secondary-button" onClick={() => setPage(page + 1)}>下一页</button>}
    {page > 0 && <button className="secondary-button" onClick={() => setPage(page - 1)}>上一页</button>}
    {deleted.length > 0 && <section className="detail-section"><h3>本次已删除证据</h3>{deleted.map((item) => <button className="secondary-button" key={item.id} onClick={async () => { try { await window.lawyerWorkbench.evidence.restore(item.id); setDeleted((current) => current.filter((value) => value.id !== item.id)); showFeedback({ kind: 'success', message: `已恢复“${item.title}”。` }); void load().catch(() => showFeedback({ kind: 'warning', message: '证据已恢复，但列表刷新失败。' })); } catch { showFeedback({ kind: 'error', message: '证据恢复失败，请稍后重试。' }); } }}><RotateCcw size={16} />恢复 {item.title}</button>)}</section>}
    {selected && <EvidenceDetail key={selected.id} caseId={caseId} evidence={selected} refresh={load} onOpenTask={onOpenTask} />}
    <DangerousActionConfirmation open={Boolean(pendingDelete)} title="删除证据" objectName={pendingDelete?.title ?? ''} impact="证据实体将进入软删除状态，关联证据附件不会被删除。" recoverability="limited" recoveryText="底层存在恢复接口，但当前缺少完整的持久化恢复入口，不能承诺可直接从界面恢复。" confirmLabel="删除证据" onCancel={() => setPendingDelete(undefined)} onConfirm={async () => { if (!pendingDelete) return; try { await window.lawyerWorkbench.evidence.remove(pendingDelete.id); } catch { throw new Error('证据删除失败，请稍后重试。'); } }} onCompleted={() => { const item = pendingDelete; setPendingDelete(undefined); if (item) setDeleted((current) => [...current, item]); showFeedback({ kind: 'success', message: `已将“${item?.title ?? '证据'}”移入已删除状态。` }); void load().catch(() => showFeedback({ kind: 'warning', message: '证据已删除，但列表刷新失败。' })); }} />
  </section>;
}

function EvidenceDetail({ caseId, evidence, refresh, onOpenTask }: { caseId: string; evidence: EvidenceRecord; refresh(): Promise<void>; onOpenTask?: (taskId: string) => void }): ReactElement {
  const [current, setCurrent] = useState(evidence);
  const [title, setTitle] = useState(evidence.title);
  const [editing, setEditing] = useState(false);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [followUpDone, setFollowUpDone] = useState<TaskRecord>();
  const { feedback, isWorking, run } = useAsyncAction();
  useEffect(() => { setCurrent(evidence); setTitle(evidence.title); setEditing(false); setFollowUpOpen(false); setFollowUpDone(undefined); }, [evidence]);
  const save = () => {
    let updated: EvidenceRecord | null = null;
    void run({ actionKey: `evidence:update:${current.id}`, execute: async () => { updated = await window.lawyerWorkbench.evidence.update({ ...current, title }); }, refresh, successMessage: '证据已保存。', failureMessage: '证据保存失败，请稍后重试。', onMutationSuccess: () => { if (updated) setCurrent(updated); setEditing(false); } });
  };
  const actionKey = `evidence:update:${current.id}`;
  useDirtyRegistration({ id: 'evidence-edit', dirty: editing && title !== current.title, saving: isWorking(actionKey),
    onDiscard: () => { setEditing(false); setTitle(current.title); } });
  return <section className="detail-section">
    <div data-editor className="section-title">
      <h2>{editing ? <input aria-label="编辑证据名称" value={title} onChange={(event) => setTitle(event.target.value)} /> : current.title}</h2>
      <span className="section-title-actions">
        <button type="button" className="secondary-button" onClick={() => { setFollowUpOpen(value => !value); setFollowUpDone(undefined); }}>记个跟进</button>
        <button className="secondary-button" disabled={editing && isWorking(actionKey)} data-save={editing ? true : undefined} onClick={() => { if (editing) save(); else setEditing(true); }}>{editing ? (isWorking(actionKey) ? '正在保存…' : '保存') : '编辑'}</button>
      </span>
    </div>
    <AsyncActionFeedback feedback={feedback} isWorking={isWorking} />
    {followUpOpen && <FollowUpComposer caseId={caseId} source={{ kind: 'evidence', id: current.id, title: current.title }} onClose={() => setFollowUpOpen(false)} onCreated={(task) => { setFollowUpOpen(false); setFollowUpDone(task); }} />}
    {followUpDone && <p className="operation-feedback success" role="status"><span>已加入本案任务「{followUpDone.title}」。</span><button type="button" className="text-button" onClick={() => onOpenTask?.(followUpDone.id)}>查看任务</button></p>}
    <dl className="detail-grid"><div><dt>类型</dt><dd>{current.evidenceType}</dd></div><div><dt>来源</dt><dd>{current.source ?? '—'}</dd></div><div><dt>状态</dt><dd>{current.status}</dd></div><div><dt>取得日期</dt><dd>{current.obtainedDate ?? '—'}</dd></div><div><dt>描述</dt><dd data-evidence-description>{current.description ?? '—'}</dd></div></dl>
    <h3>人工评价</h3>
    <p>真实性：{current.authenticityStatus} 关联性：{current.relevanceStatus} 可采性：{current.admissibilityStatus}</p>
    <EvidenceFiles evidenceId={current.id} />
  </section>;
}

function EvidenceFiles({ evidenceId }: { evidenceId: string }): ReactElement {
  const [files, setFiles] = useState<Array<{ id: string; originalFileName: string; mimeType: string | null; fileSize: number; sha256: string }>>([]);
  const [deleted, setDeleted] = useState<typeof files>([]);
  const [pendingDelete, setPendingDelete] = useState<typeof files[number]>();
  const adding = useRef(false);
  const [addingState, setAddingState] = useState(false);
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();
  const load = useCallback(async () => {
    const [activeFiles, deletedFiles] = await Promise.all([window.lawyerWorkbench.evidenceFiles.list(evidenceId), window.lawyerWorkbench.evidenceFiles.listDeleted(evidenceId)]);
    setFiles(activeFiles as typeof files);
    setDeleted(deletedFiles as typeof files);
  }, [evidenceId]);
  useEffect(() => { void load().catch(() => showFeedback({ kind: 'error', message: '证据文件加载失败，请稍后重新加载。' })); }, [load, showFeedback]);
  const retryLoad = () => { void run({ actionKey: 'refresh', execute: async () => undefined, refresh: load, successMessage: '证据文件列表已重新加载。', failureMessage: '证据文件列表刷新失败，请稍后重试。' }); };
  useDirtyRegistration({ id: 'evidence-file-batch', dirty: false, saving: addingState, getSaving: () => adding.current, onDiscard: () => undefined });
  const add = async (dropped?: File[]) => {
    if (adding.current) return;
    adding.current = true;
    setAddingState(true);
    showFeedback(undefined);
    try {
      const selected = await (dropped ? window.lawyerWorkbench.evidenceFiles.drop(dropped) : window.lawyerWorkbench.evidenceFiles.select()) as Array<{ uploadToken: string }>;
      if (selected.length === 0) return;
      const results = await Promise.allSettled(selected.map((file) => window.lawyerWorkbench.evidenceFiles.add(evidenceId, file.uploadToken)));
      const addedCount = results.filter((result) => result.status === 'fulfilled').length;
      const failedCount = results.length - addedCount;
      if (addedCount === 0) { showFeedback({ kind: 'error', message: '附件未添加。请重新选择文件后重试。' }); return; }
      try { await load(); } catch {
        showFeedback({ kind: 'warning', message: `已添加 ${addedCount} 个附件，但列表刷新失败。`, retryLabel: '重新加载', onRetry: retryLoad });
        return;
      }
      showFeedback(failedCount === 0 ? { kind: 'success', message: `已添加 ${addedCount} 个附件。` } : { kind: 'warning', message: `已添加 ${addedCount} 个附件，${failedCount} 个未添加。请重新选择未添加的文件后重试。` });
    } catch { showFeedback({ kind: 'error', message: '附件添加失败，请重新选择文件后重试。' }); } finally { adding.current = false; setAddingState(false); }
  };
  return <section className="detail-section drop-files" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void add(Array.from(event.dataTransfer.files)); }}>
    <div className="section-title"><h3>证据文件</h3><small>可拖入多个文件</small><button className="secondary-button" disabled={addingState} onClick={() => void add()}><FileUp size={16} />{addingState ? '正在添加…' : '添加文件'}</button></div>
    <AsyncActionFeedback feedback={feedback} isWorking={isWorking} />
    {files.map((file) => <div className="document-row" key={file.id}>
      <span><strong title={file.originalFileName}>{file.originalFileName}</strong><small>{file.mimeType ?? '未知'} · {file.fileSize} bytes · {file.sha256.slice(0, 12)}</small></span>
      <div><FileActions kind="evidenceFiles" id={file.id} name={file.originalFileName} feedback={showFeedback} /><IconTooltipButton className="icon-button" label="删除附件" onClick={() => setPendingDelete(file)}><Trash2 size={16} /></IconTooltipButton></div>
    </div>)}
    {deleted.length > 0 && <section className="detail-section"><h3>已删除文件</h3>{deleted.map((file) => { const actionKey = `evidence-file:restore:${file.id}`; return <div className="document-row" key={file.id}><span><strong title={file.originalFileName}>{file.originalFileName}</strong><small>已删除 · {file.sha256.slice(0, 12)}</small></span><button className="secondary-button" disabled={isWorking(actionKey)} onClick={() => void run({ actionKey, execute: async () => { await window.lawyerWorkbench.evidenceFiles.restore(file.id); }, refresh: load, successMessage: `已恢复“${file.originalFileName}”。`, failureMessage: '恢复证据文件失败，请稍后重试。' })}><RotateCcw size={16} />{isWorking(actionKey) ? '正在恢复…' : '恢复'}</button></div>; })}</section>}
    <DangerousActionConfirmation open={Boolean(pendingDelete)} title="删除证据附件" objectName={pendingDelete?.originalFileName ?? ''} impact="附件将进入已删除文件列表，并从当前受控文件位置移入本地回收站。" recoverability="recoverable" recoveryText="可通过当前证据的已删除文件列表恢复该附件。" confirmLabel="删除附件" onCancel={() => setPendingDelete(undefined)} onConfirm={async () => { if (!pendingDelete) return; try { await window.lawyerWorkbench.evidenceFiles.remove(pendingDelete.id); } catch { throw new Error('证据附件删除失败，请稍后重试。'); } }} onCompleted={() => { const name = pendingDelete?.originalFileName ?? '证据附件'; setPendingDelete(undefined); showFeedback({ kind: 'success', message: `已将“${name}”移入已删除文件列表。` }); void load().catch(() => showFeedback({ kind: 'warning', message: '附件已删除，但列表刷新失败。' })); }} />
  </section>;
}