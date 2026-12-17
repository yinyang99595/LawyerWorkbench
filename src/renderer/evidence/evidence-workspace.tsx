import { type ReactElement } from 'react';
import { CasePicker } from '../components/case-picker';
import { usePageState } from '../components/page-state';
import { EvidencePanel } from './evidence-panel';
import { IssuePanel } from './issue-panel';
import { MatrixPanel } from './matrix-panel';
import { useUnsavedChangesNavigation } from '../components/unsaved-changes-guard';

interface EvidenceWorkspaceProps {
  onOpenCase(id: string): void;
}

type EvidenceSection = 'evidence' | 'issues' | 'matrix';

export function EvidenceWorkspace({ onOpenCase }: EvidenceWorkspaceProps): ReactElement {
  const [caseId, setCaseId] = usePageState('case', '');
  const [section, setSection] = usePageState<EvidenceSection>('section', 'evidence');
  const { requestNavigation } = useUnsavedChangesNavigation();

  return <section className="case-list-page">
    <div className="page-heading"><div><p className="eyebrow">材料与争点管理</p><h1>证据</h1></div></div>
    <>
      <div className="list-toolbar"><CasePicker label="选择证据案件" value={caseId} onChange={id => requestNavigation(() => setCaseId(id))} />
        {caseId && <button type="button" className="secondary-button" onClick={() => onOpenCase(caseId)}>打开案件详情</button>}</div>
      {caseId ? <><div className="list-scope-tabs"><button type="button" className={section === 'evidence' ? 'scope-tab active' : 'scope-tab'} onClick={() => requestNavigation(() => setSection('evidence'))}>证据</button><button type="button" className={section === 'issues' ? 'scope-tab active' : 'scope-tab'} onClick={() => requestNavigation(() => setSection('issues'))}>争议焦点</button><button type="button" className={section === 'matrix' ? 'scope-tab active' : 'scope-tab'} onClick={() => requestNavigation(() => setSection('matrix'))}>证据矩阵</button></div>{section === 'evidence' ? <EvidencePanel caseId={caseId} /> : section === 'issues' ? <IssuePanel caseId={caseId} /> : <MatrixPanel caseId={caseId} />}</> : <p className="subtle-empty">选择案件后可维护证据、证据文件、争议焦点和证据矩阵。</p>}
    </>
  </section>;
}
