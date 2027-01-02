import { usePageState } from '../components/page-state';
import { IconTooltipButton } from '../components/icon-tooltip';
import { type ReactElement, useCallback, useEffect, useState } from 'react';
import { Archive, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { ISSUE_STATUSES, type IssueRecord } from '../../shared/evidence';
import { AsyncActionFeedback, useAsyncAction } from '../components/use-async-action';
import { useDirtyRegistration, useDirtySnapshot } from '../components/unsaved-changes-guard';
import { CustomSelect } from '../components/custom-select';

type IssueAction = (actionKey: string, operation: () => Promise<void>, successMessage: string, failureMessage: string, onMutationSuccess?: () => void) => void;

export function IssuePanel({ caseId, targetId }: { caseId: string; targetId?: string }): ReactElement {
  const [items, setItems] = useState<IssueRecord[]>([]);
  const [title, setTitle] = useState('');
  const [query, setQuery] = usePageState('issue.query.' + caseId, '');
  const [status, setStatus] = usePageState('issue.status.' + caseId, '');
  const [sortBy, setSortBy] = usePageState('issue.sortBy.' + caseId, 'updatedAt');
  const [sortDirection, setSortDirection] = usePageState('issue.sortDirection.' + caseId, 'desc');
  const [page, setPage] = usePageState('issue.page.' + caseId, 0);
  const [deleted, setDeleted] = useState<IssueRecord[]>([]);
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();

  const load = useCallback(async () => {
    const result = await window.lawyerWorkbench.evidence.listIssues({ caseId, targetId, query, status: status || undefined, sortBy, sortDirection, limit: 10, offset: page * 10 });
    setItems((result as { items: IssueRecord[] }).items);
  }, [targetId, caseId, page, query, sortBy, sortDirection, status]);
  useEffect(() => { void load().catch(() => showFeedback({ kind: 'error', message: '争议焦点列表加载失败，请稍后重新加载。' })); }, [load, showFeedback]);
  const runAction: IssueAction = (actionKey, operation, successMessage, failureMessage, onMutationSuccess) => {
    void run({ actionKey, execute: operation, refresh: load, successMessage, failureMessage, onMutationSuccess });
  };
  const add = () => runAction('issue:create', async () => {
    await window.lawyerWorkbench.evidence.createIssue({ caseId, title, description: null, status: '待分析', priority: '普通', notes: null });
  }, '争议焦点已创建。', '争议焦点创建失败，请稍后重试。', () => setTitle(''));

  return <section className="detail-section">
    <div className="section-title"><h2>争议焦点</h2></div>
    <AsyncActionFeedback feedback={feedback} isWorking={isWorking} />
    <div className="document-upload-form">
      <input aria-label="搜索争议焦点" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="搜索标题或描述" />
      <CustomSelect aria-label="争议焦点状态筛选" value={status} options={[{ value: '', label: '全部状态' }, ...ISSUE_STATUSES]} onChange={(value) => { setStatus(value); setPage(0); }} />
      <CustomSelect aria-label="争议焦点排序" value={sortBy} options={[{ value: 'updatedAt', label: '按更新时间' }, { value: 'createdAt', label: '按创建时间' }, { value: 'title', label: '按标题' }, { value: 'priority', label: '按优先级' }, { value: 'status', label: '按状态' }]} onChange={(value) => { setSortBy(value); setPage(0); }} />
      <CustomSelect aria-label="争议焦点排序方向" value={sortDirection} options={[{ value: 'desc', label: '降序' }, { value: 'asc', label: '升序' }]} onChange={(value) => { setSortDirection(value); setPage(0); }} />
      <input aria-label="争议焦点" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="争议焦点" />
      <button className="primary-button" disabled={isWorking('issue:create')} data-save onClick={add}><Plus size={16} />{isWorking('issue:create') ? '正在创建…' : '新建焦点'}</button>
    </div>
    {items.length === 0 ? <p className="subtle-empty">暂无争议焦点</p> : <div className="document-list">{items.map((item) => <IssueRow key={item.id} item={item} reload={load} onDelete={() => setDeleted((current) => [...current, item])} onAction={runAction} isWorking={isWorking} />)}</div>}
    {items.length === 10 && <button className="secondary-button" onClick={() => setPage(page + 1)}>下一页</button>}
    {page > 0 && <button className="secondary-button" onClick={() => setPage(page - 1)}>上一页</button>}
    {deleted.length > 0 && <section className="detail-section"><h3>本次已删除焦点</h3>{deleted.map((item) => <button className="secondary-button" disabled={isWorking(`issue:restore:${item.id}`)} key={item.id} onClick={() => runAction(`issue:restore:${item.id}`, async () => { await window.lawyerWorkbench.evidence.restoreIssue(item.id); }, `已恢复“${item.title}”。`, '争议焦点恢复失败，请稍后重试。', () => setDeleted((current) => current.filter((value) => value.id !== item.id)))}><RotateCcw size={16} />{isWorking(`issue:restore:${item.id}`) ? '正在恢复…' : `恢复 ${item.title}`}</button>)}</section>}
  </section>;
}

function IssueRow({ item, reload, onDelete, onAction, isWorking }: { item: IssueRecord; reload(): Promise<void>; onDelete(): void; onAction: IssueAction; isWorking(actionKey: string): boolean }): ReactElement {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? '');
  const [status, setStatus] = useState(item.status);
  const [priority, setPriority] = useState(item.priority);
  const updateKey = `issue:update:${item.id}`;
  const archiveKey = `issue:archive:${item.id}`;
  const restoreArchiveKey = `issue:unarchive:${item.id}`;
  const draft = { title, description, status, priority };
  const { dirty, markClean, restoreBaseline } = useDirtySnapshot(draft);
  const discard = () => { const baseline = restoreBaseline(); setTitle(baseline.title); setDescription(baseline.description); setStatus(baseline.status); setPriority(baseline.priority); setEditing(false); };
  useDirtyRegistration({ id: `issue-edit:${item.id}`, dirty: editing && dirty, saving: isWorking(updateKey), getSaving: () => isWorking(updateKey), onDiscard: discard });
  const save = () => onAction(updateKey, async () => { await window.lawyerWorkbench.evidence.updateIssue({ ...item, title, description, status, priority }); }, '争议焦点已保存。', '争议焦点保存失败，请稍后重试。', () => { markClean(draft); setEditing(false); });
  return <div data-editor className="document-row"><span>{editing ? <><input aria-label="编辑争议焦点标题" value={title} onChange={(event) => setTitle(event.target.value)} /><textarea value={description} onChange={(event) => setDescription(event.target.value)} /><CustomSelect aria-label="编辑争议焦点状态" value={status} options={ISSUE_STATUSES} onChange={(value) => setStatus(value as typeof item.status)} /><CustomSelect aria-label="编辑争议焦点优先级" value={priority} options={['低', '普通', '高', '紧急']} onChange={(value) => setPriority(value as typeof item.priority)} /></> : <><strong>{item.title}</strong><small>{item.status} · {item.priority} · {item.evidenceCount} 项证据</small></>}</span><div>{editing ? <button className="icon-button" title="保存" disabled={isWorking(updateKey)} data-save onClick={save}>{isWorking(updateKey) ? '…' : '保存'}</button> : <IconTooltipButton className="icon-button" label="编辑" disabled={isWorking(updateKey)} onClick={() => { markClean(draft); setEditing(true); }}><Pencil size={16} /></IconTooltipButton>}{item.archivedAt ? <IconTooltipButton className="icon-button" label="取消归档" disabled={isWorking(restoreArchiveKey)} onClick={() => onAction(restoreArchiveKey, async () => { await window.lawyerWorkbench.evidence.unarchiveIssue(item.id); }, '争议焦点已取消归档。', '取消归档失败，请稍后重试。')}><RotateCcw size={16} /></IconTooltipButton> : <IconTooltipButton className="icon-button" label="归档" disabled={isWorking(archiveKey)} onClick={() => onAction(archiveKey, async () => { await window.lawyerWorkbench.evidence.archiveIssue(item.id); }, '争议焦点已归档。', '争议焦点归档失败，请稍后重试。')}><Archive size={16} /></IconTooltipButton>}<IconTooltipButton className="icon-button" label="删除" onClick={async () => { await window.lawyerWorkbench.evidence.removeIssue(item.id); onDelete(); void reload(); }}><Trash2 size={16} /></IconTooltipButton></div></div>;
}
