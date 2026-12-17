import { type ReactElement } from 'react';
import { CasePicker } from '../components/case-picker';
import { usePageState } from '../components/page-state';
import { DocumentPanel } from './document-panel';
import { useUnsavedChangesNavigation } from '../components/unsaved-changes-guard';

interface DocumentWorkspaceProps {
  onOpenCase(id: string): void;
}

export function DocumentWorkspace({ onOpenCase }: DocumentWorkspaceProps): ReactElement {
  const [caseId, setCaseId] = usePageState('case', '');
  const { requestNavigation } = useUnsavedChangesNavigation();

  return <section className="case-list-page">
    <div className="page-heading"><div><p className="eyebrow">材料管理</p><h1>文书</h1></div></div>
    <>
      <div className="list-toolbar"><CasePicker label="选择文书案件" value={caseId} onChange={id => requestNavigation(() => setCaseId(id))} />
        {caseId && <button type="button" className="secondary-button" onClick={() => onOpenCase(caseId)}>打开案件详情</button>}</div>
      {caseId ? <DocumentPanel caseId={caseId} /> : <p className="subtle-empty">选择案件后可查看、上传、打开、归档或恢复该案件的文书。</p>}
    </>
  </section>;
}
