import { type ReactElement, useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { DangerousActionConfirmation } from '../components/dangerous-action-confirmation';
import { AsyncActionFeedback, useAsyncAction } from '../components/use-async-action';
import { useDirtyRegistration, useDirtySnapshot } from '../components/unsaved-changes-guard';
import { RELATION_TYPES, STRENGTHS, type EvidenceRecord, type IssueEvidenceRecord, type IssueRecord } from '../../shared/evidence';

type MatrixAction = (actionKey: string, operation: () => Promise<void>, successMessage: string, failureMessage: string, onMutationSuccess?: () => void) => void;

export function MatrixPanel({ caseId }: { caseId: string }): ReactElement {
  const [items, setItems] = useState<IssueEvidenceRecord[]>([]);
  const [issues, setIssues] = useState<IssueRecord[]>([]);
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [issueId, setIssueId] = useState('');
  const [evidenceId, setEvidenceId] = useState('');
  const [relationType, setRelationType] = useState('支持');
  const [strength, setStrength] = useState('未评价');
  const [editing, setEditing] = useState<IssueEvidenceRecord>();
  const [pendingRemoval, setPendingRemoval] = useState<IssueEvidenceRecord>();
  const { feedback, isWorking, run, showFeedback } = useAsyncAction();

  const load = useCallback(async () => {
    const [relations, issueResult, evidenceResult] = await Promise.all([
      window.lawyerWorkbench.evidence.matrix(caseId),
      window.lawyerWorkbench.evidence.listIssues({ caseId, query: '', limit: 100, offset: 0 }),
      window.lawyerWorkbench.evidence.list({ caseId, query: '', limit: 100, offset: 0 })
    ]);
    setItems(relations);
    setIssues((issueResult as { items: IssueRecord[] }).items);
    setEvidence((evidenceResult as { items: EvidenceRecord[] }).items);
  }, [caseId]);
  useEffect(() => { void load().catch(() => showFeedback({ kind: 'error', message: '证据矩阵加载失败，请稍后重新加载。' })); }, [load, showFeedback]);
  const runAction: MatrixAction = (actionKey, operation, successMessage, failureMessage, onMutationSuccess) => {
    void run({ actionKey, execute: operation, refresh: load, successMessage, failureMessage, onMutationSuccess });
  };
  const add = () => runAction('matrix:create', async () => {
    await window.lawyerWorkbench.evidence.link({ issueId, evidenceId, relationType, strength, proofDescription: null, notes: null });
  }, '证据关联已建立。', '建立证据关联失败，请稍后重试。', () => { setIssueId(''); setEvidenceId(''); });

  return <section className="detail-section">
    <h2>证据矩阵</h2>
    <AsyncActionFeedback feedback={feedback} isWorking={isWorking} />
    <div className="document-upload-form">
      <select aria-label="选择争议焦点" value={issueId} onChange={(event) => setIssueId(event.target.value)}><option value="">选择争议焦点</option>{issues.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
      <select aria-label="选择证据" value={evidenceId} onChange={(event) => setEvidenceId(event.target.value)}><option value="">选择证据</option>{evidence.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
      <select value={relationType} onChange={(event) => setRelationType(event.target.value)}>{RELATION_TYPES.map((item) => <option key={item}>{item}</option>)}</select>
      <select value={strength} onChange={(event) => setStrength(event.target.value)}>{STRENGTHS.map((item) => <option key={item}>{item}</option>)}</select>
      <button className="primary-button" disabled={!issueId || !evidenceId || isWorking('matrix:create')} onClick={add}>{isWorking('matrix:create') ? '正在建立…' : '建立关联'}</button>
    </div>
    {items.length === 0 ? <p className="subtle-empty">暂无证据关联。请先创建争议焦点和证据。</p> : <div className="case-table-wrap"><table className="case-table"><thead><tr><th>争议焦点</th><th>证据</th><th>方向</th><th>证明力</th><th>说明</th><th></th></tr></thead><tbody>{items.map((item) => <tr key={`${item.issueId}-${item.evidenceId}`}><td>{item.issueTitle}</td><td>{item.evidenceTitle}</td><td>{item.relationType}</td><td>{item.strength}</td><td>{item.proofDescription ?? '—'}</td><td><button className="icon-button" title="编辑关联" disabled={isWorking(`matrix:update:${item.issueId}:${item.evidenceId}`)} onClick={() => setEditing(item)}><Pencil size={16} /></button><button className="icon-button" title="删除关联" onClick={() => setPendingRemoval(item)}><Trash2 size={16} /></button></td></tr>)}</tbody></table></div>}
    {editing && <EditLink item={editing} close={() => setEditing(undefined)} onAction={runAction} isWorking={isWorking} />}
    <DangerousActionConfirmation open={Boolean(pendingRemoval)} title="解除证据矩阵关联" objectName={pendingRemoval ? `${pendingRemoval.issueTitle} × ${pendingRemoval.evidenceTitle}` : ''} impact="将永久解除当前证据与争议焦点的关联。不会删除证据、争议焦点或附件。" recoverability="irreversible" recoveryText="原关联方向、证明力和说明不会自动恢复；如有需要，只能手工重新建立关联。" confirmLabel="解除关联" onCancel={() => setPendingRemoval(undefined)} onConfirm={async () => { if (!pendingRemoval) return; try { await window.lawyerWorkbench.evidence.removeLink(pendingRemoval.issueId, pendingRemoval.evidenceId); } catch { throw new Error('解除关联失败，请稍后重试。'); } }} onCompleted={() => { const name = pendingRemoval ? `${pendingRemoval.issueTitle} × ${pendingRemoval.evidenceTitle}` : '关联'; setPendingRemoval(undefined); showFeedback({ kind: 'success', message: `已解除“${name}”的关联。` }); void load().catch(() => showFeedback({ kind: 'warning', message: '关联已解除，但列表刷新失败。' })); }} />
  </section>;
}

function EditLink({ item, close, onAction, isWorking }: { item: IssueEvidenceRecord; close(): void; onAction: MatrixAction; isWorking(actionKey: string): boolean }): ReactElement {
  const [relationType, setRelationType] = useState(item.relationType);
  const [strength, setStrength] = useState(item.strength);
  const [proofDescription, setProofDescription] = useState(item.proofDescription ?? '');
  const [notes, setNotes] = useState(item.notes ?? '');
  const actionKey = `matrix:update:${item.issueId}:${item.evidenceId}`;
  const draft = { relationType, strength, proofDescription, notes };
  const { dirty, markClean } = useDirtySnapshot(draft);
  useDirtyRegistration({ id: `matrix-edit:${item.issueId}:${item.evidenceId}`, dirty, saving: isWorking(actionKey), getSaving: () => isWorking(actionKey), onDiscard: close });
  return <div className="document-upload-form"><select value={relationType} onChange={(event) => setRelationType(event.target.value as typeof item.relationType)}>{RELATION_TYPES.map((value) => <option key={value}>{value}</option>)}</select><select value={strength} onChange={(event) => setStrength(event.target.value as typeof item.strength)}>{STRENGTHS.map((value) => <option key={value}>{value}</option>)}</select><input value={proofDescription} onChange={(event) => setProofDescription(event.target.value)} placeholder="证明说明" /><input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="备注" /><button className="primary-button" data-save disabled={isWorking(actionKey)} onClick={() => onAction(actionKey, async () => { await window.lawyerWorkbench.evidence.updateLink({ ...item, relationType, strength, proofDescription, notes }); }, '证据关联已保存。', '保存证据关联失败，请稍后重试。', () => { markClean(draft); close(); })}>{isWorking(actionKey) ? '正在保存…' : '保存关联'}</button></div>;
}
