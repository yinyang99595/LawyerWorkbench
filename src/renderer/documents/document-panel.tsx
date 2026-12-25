import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Archive, BookOpen, FileUp, RotateCcw, Trash2 } from 'lucide-react';
import { DOCUMENT_STATUSES, DOCUMENT_TYPES, type DocumentRecord, type SelectedDocumentFile } from '../../shared/documents';
import { FileActions } from '../components/file-actions';
import { FocusReadDialog } from '../components/focus-read-dialog';
import { DangerousActionConfirmation } from '../components/dangerous-action-confirmation';
import { AsyncActionFeedback, useAsyncAction } from '../components/use-async-action';
import { useDirtyRegistration, useDirtySnapshot } from '../components/unsaved-changes-guard';

export function DocumentPanel({ caseId, targetId }: { caseId: string; targetId?: string }): ReactElement {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [selected, setSelected] = useState<SelectedDocumentFile>();
  const [title, setTitle] = useState('');
  const [documentType, setDocumentType] = useState('其他');
  const [status, setStatus] = useState('草稿');
  const [documentDate, setDocumentDate] = useState('');
  const [pendingDelete, setPendingDelete] = useState<DocumentRecord>();
  const [reading, setReading] = useState<DocumentRecord>();
  const [flashId, setFlashId] = useState<string>();
  const flashTimer = useRef<number | undefined>(undefined);
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();
  const draft = { hasSelectedFile: Boolean(selected), title, documentType, status, documentDate };
  const { dirty, markClean, restoreBaseline } = useDirtySnapshot(draft);
  const discard = () => {
    const baseline = restoreBaseline();
    setSelected(undefined); setTitle(baseline.title); setDocumentType(baseline.documentType); setStatus(baseline.status); setDocumentDate(baseline.documentDate);
  };
  useDirtyRegistration({ id: `document-draft:${caseId}`, dirty, saving: isWorking('document:create'), getSaving: () => isWorking('document:create'), onDiscard: discard });
  const load = useCallback(async () => {
    if (targetId) {
      const item = await window.lawyerWorkbench.documents.get(targetId);
      setDocuments(item && !item.deletedAt && item.caseId === caseId ? [item] : []);
      return;
    }
    const result = await window.lawyerWorkbench.documents.list({ caseId, query: '', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 });
    setDocuments(result.items);
  }, [caseId, targetId]);
  useEffect(() => { void load().catch(() => showFeedback({ kind: 'error', message: '文书列表加载失败，请稍后重新加载。' })); }, [load, showFeedback]);
  const choose = async () => {
    try {
      const file = await window.lawyerWorkbench.documents.selectFile();
      if (file) { setSelected(file); setTitle(file.originalFileName.replace(/\.[^.]+$/, '')); showFeedback(undefined); }
    } catch { showFeedback({ kind: 'error', message: '文件选择失败，请选择受支持的文件。' }); }
  };
  const create = () => {
    if (!selected) { showFeedback({ kind: 'error', message: '请先选择文书文件。' }); return; }
    void run({ actionKey: 'document:create', execute: async () => { const created = await window.lawyerWorkbench.documents.create({ caseId, title, documentType, documentDate, status: status as '草稿', description: null, notes: null, uploadToken: selected.uploadToken }); if (created?.id) setFlashId(created.id); }, refresh: load, successMessage: '文书已保存。', failureMessage: '文书保存失败，请检查文件和元数据后重试。', onMutationSuccess: () => { setSelected(undefined); setTitle(''); markClean({ hasSelectedFile: false, title: '', documentType, status, documentDate }); } });
  };
  // 新建文书后把新行带入视口并高亮。
  useEffect(() => {
    if (!flashId) return undefined;
    const row = document.querySelector<HTMLElement>(`[data-document-id="${flashId}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlashId(undefined), 1200);
    return () => { if (flashTimer.current) window.clearTimeout(flashTimer.current); };
  }, [flashId, documents]);

  const importing = useRef(false);
  const [batchBusy, setBatchBusy] = useState(false);
  useDirtyRegistration({ id: 'document-batch', dirty: false, saving: batchBusy, getSaving: () => importing.current, onDiscard: () => undefined });
  const batch = async (dropped?: File[]) => {
    if (importing.current) return;
    importing.current = true;
    setBatchBusy(true);
    showFeedback(undefined);
    try {
      const api = window.lawyerWorkbench.documents;
      const files = dropped ? await api.drop(dropped) : await api.selectMany();
      if (!files.length) return;
      let added = 0;
      const failed: string[] = [];
      for (const file of files) {
        try {
          await api.create({ caseId, title: file.originalFileName.replace(/\.[^.]+$/, '').slice(0, 200),
            documentType: '其他', status: '草稿', description: null, documentDate: null, notes: null, uploadToken: file.uploadToken });
          added++;
        } catch { failed.push(file.originalFileName); }
      }
      await load().catch(() => { throw new Error('refresh'); });
      showFeedback(added === files.length ? { kind: 'success', message: '已添加 ' + added + ' 份文书。' }
        : { kind: 'warning', message: '已添加 ' + added + ' 份，失败 ' + (files.length - added) + ' 份。请检查文件占用，仅重试以下文件：' + failed.join('、') });
    } catch (error) {
      showFeedback({ kind: 'error', message: error instanceof Error && error.message === 'refresh'
        ? '已处理导入，但列表刷新失败。请重新打开案件核对，勿重复导入。' : '请检查文件类型、数量和权限后再导入。' });
    } finally { importing.current = false; setBatchBusy(false); }
  };
  const action = (actionKey: string, operation: () => Promise<unknown>, successMessage: string, failureMessage: string) => {
    void run({ actionKey, execute: async () => { await operation(); }, refresh: load, successMessage, failureMessage });
  };
  return <section className="detail-section drop-files" onDragOver={event => event.preventDefault()} onDrop={event => {
    event.preventDefault(); batch(Array.from(event.dataTransfer.files));
  }}><div className="section-title"><h2>文书</h2><small>{targetId ? "定位结果" : "当前文书"} · {documents.length} 份</small>
  <small>可拖入多个文件，按文件名保存为草稿</small>
  <button type="button" className="secondary-button" disabled={batchBusy} onClick={() => batch()}>批量添加</button><button className="primary-button" onClick={() => void choose()}><FileUp size={16} /> 添加文书</button></div><AsyncActionFeedback feedback={feedback} isWorking={isWorking} />{selected && <div className="document-upload-form"><strong>{selected.originalFileName}</strong><small>{formatSize(selected.fileSize)} · {selected.mimeType ?? '未知类型'}</small><input autoFocus aria-label="文书名称" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="文书名称" /><select aria-label="文书类型" value={documentType} onChange={(event) => setDocumentType(event.target.value)}>{DOCUMENT_TYPES.map((value) => <option key={value}>{value}</option>)}</select><select aria-label="文书状态" value={status} onChange={(event) => setStatus(event.target.value)}>{DOCUMENT_STATUSES.map((value) => <option key={value}>{value}</option>)}</select><input aria-label="文书日期" type="date" value={documentDate} onChange={(event) => setDocumentDate(event.target.value)} /><button className="primary-button" disabled={isWorking('document:create')} data-save onClick={create}>{isWorking('document:create') ? '正在保存…' : '保存文书'}</button></div>}{documents.length === 0 ? <p className="subtle-empty">暂无文书</p> : <div className="document-list">{documents.map((document) => { const archiveKey = `document:${document.archivedAt ? 'unarchive' : 'archive'}:${document.id}`; return <div key={document.id} className={`document-row${document.id === flashId ? ' flash' : ''}`} data-document-id={document.id}><span><strong title={document.title}>{document.title}</strong><small>{document.documentType} · {document.originalFileName} · {formatSize(document.fileSize)}{document.originalFileName.toLowerCase().endsWith('.txt') ? '' : ' · 应用内暂不可读，可用只读副本'}</small></span><span>{document.status}</span><div className="row-actions">{document.originalFileName.toLowerCase().endsWith('.txt') && <button type="button" className="icon-button" title="专注阅读" aria-label={'专注阅读：' + document.title} onClick={() => setReading(document)}><BookOpen size={16} /></button>}<FileActions kind="documents" id={document.id} name={document.originalFileName} feedback={showFeedback} />{document.archivedAt ? <button className="icon-button" title="取消归档" disabled={isWorking(archiveKey)} onClick={() => action(archiveKey, () => window.lawyerWorkbench.documents.unarchive(document.id), '文书已取消归档。', '取消归档失败，请稍后重试。')}><RotateCcw size={16} /></button> : <button className="icon-button" title="归档" disabled={isWorking(archiveKey)} onClick={() => action(archiveKey, () => window.lawyerWorkbench.documents.archive(document.id), '文书已归档。', '文书归档失败，请稍后重试。')}><Archive size={16} /></button>}<button className="icon-button" title="删除文书" onClick={() => setPendingDelete(document)}><Trash2 size={16} /></button></div></div>; })}</div>}<DangerousActionConfirmation open={Boolean(pendingDelete)} title="删除文书" objectName={pendingDelete?.title ?? ''} impact="文书将进入软删除状态，受控附件会同步移入本地回收站。" recoverability="limited" recoveryText="底层存在恢复能力，但当前没有完整的已删除文书界面，不能承诺可直接从界面恢复。" confirmLabel="删除文书" onCancel={() => setPendingDelete(undefined)} onConfirm={async () => { if (!pendingDelete) return; try { await window.lawyerWorkbench.documents.remove(pendingDelete.id); } catch { throw new Error('文书删除失败，请稍后重试。'); } }} onCompleted={() => { const name = pendingDelete?.title ?? '文书'; setPendingDelete(undefined); showFeedback({ kind: 'success', message: `已将“${name}”移入已删除状态。` }); void load().catch(() => showFeedback({ kind: 'warning', message: '文书已删除，但列表刷新失败。' })); }} />{reading && <FocusReadDialog document={reading} caseId={caseId} onClose={() => setReading(undefined)} />}</section>;
}

function formatSize(size: number): string { return size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`; }
