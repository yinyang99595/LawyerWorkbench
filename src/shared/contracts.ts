export const APPLICATION_NAME = '个人律师工作台';

import type { CaseClientRecord, CaseCounts, CaseCreateInput, CaseDashboard, CaseListRequest, CaseListResult, CaseRecord, CaseStatus, CaseUpdateInput } from './cases';
import type { ClientCaseRecord, ClientCreateInput, ClientDashboard, ClientListRequest, ClientListResult, ClientRecord, ClientUpdateInput } from './clients';
import type { DocumentContent, DocumentCreateInput, DocumentListRequest, DocumentListResult, DocumentRecord, DocumentUpdateInput, SelectedDocumentFile } from './documents';
import type { EvidenceInput, EvidenceRecord, IssueEvidenceRecord, IssueInput, IssueRecord } from './evidence';
import type { AppConfiguration, BackupSummary, SettingsUpdateInput } from './settings';
import type { CalendarEventCreateInput, CalendarEventRecord, CalendarEventUpdateInput, TaskCreateFromDraftInput, TaskCreateInput, TaskListRequest, TaskListResult, TaskRecord, TaskUpdateInput } from './tasks';
import type { TaskDraftGetInput, TaskDraftRecord, TaskDraftRemoveInput, TaskDraftSaveInput } from './task-drafts';
import type { UiPreferences, UiPreferencesPatch } from './ui-preferences';
import type { AiConfigSaveInput, AiConfigView, AiConnectionTestInput, AiConnectionTestResult, SummaryGenerateInput, SummaryGenerateResult, SummaryOptions, SummaryPreviewResult, SummarySelectionInput } from './ai';
import type { AssistantEvent, AssistantHistory, AssistantHistoryInput, AssistantOptions, AssistantRebuildResult, AssistantStartInput, AssistantStartResult } from './assistant';

export interface StartupState {
  applicationName: string;
  dataDirectory: string;
  databaseSchemaVersion: number;
}

export type WindowCloseState = 'clean' | 'dirty' | 'saving';
export interface WindowCloseRequest { requestId: number; }

export interface SystemApi {
  getStartupState(): Promise<StartupState>;
  onCloseRequested(listener: (request: WindowCloseRequest) => void): () => void;
  respondToClose(requestId: number, state: WindowCloseState): void;
}

export interface CaseApi {
  list(request: CaseListRequest): Promise<CaseListResult>;
  get(id: string): Promise<CaseRecord | null>;
  create(input: CaseCreateInput): Promise<CaseRecord>;
  update(input: CaseUpdateInput): Promise<CaseRecord>;
  setStatus(id: string, status: CaseStatus): Promise<CaseRecord>;
  archive(id: string): Promise<CaseRecord>;
  unarchive(id: string): Promise<CaseRecord>;
  remove(id: string): Promise<void>;
  restore(id: string): Promise<CaseRecord>;
  getDashboard(): Promise<CaseDashboard>;
  getClients(id: string): Promise<CaseClientRecord[]>;
  count(request: CaseListRequest): Promise<CaseCounts>;
}

export interface ClientApi {
  list(request: ClientListRequest): Promise<ClientListResult>;
  get(id: string): Promise<ClientRecord | null>;
  create(input: ClientCreateInput): Promise<ClientRecord>;
  update(input: ClientUpdateInput): Promise<ClientRecord>;
  archive(id: string): Promise<ClientRecord>;
  unarchive(id: string): Promise<ClientRecord>;
  remove(id: string): Promise<void>;
  restore(id: string): Promise<ClientRecord>;
  getCases(id: string): Promise<ClientCaseRecord[]>;
  getDashboard(): Promise<ClientDashboard>;
}
export interface DocumentApi {
  selectMany(): Promise<SelectedDocumentFile[]>;
  exportCopy(id: string): Promise<boolean>;
  drop(files: File[]): Promise<SelectedDocumentFile[]>;
  readContent(id: string): Promise<DocumentContent>;
  selectFile(): Promise<SelectedDocumentFile | null>; list(request: DocumentListRequest): Promise<DocumentListResult>; get(id: string): Promise<DocumentRecord | null>; create(input: DocumentCreateInput): Promise<DocumentRecord>; update(input: DocumentUpdateInput): Promise<DocumentRecord>; archive(id: string): Promise<DocumentRecord>; unarchive(id: string): Promise<DocumentRecord>; remove(id: string): Promise<void>; restore(id: string): Promise<DocumentRecord>; open(id: string): Promise<void>; }
export interface EvidenceApi { create(input: EvidenceInput): Promise<EvidenceRecord>; list(request: unknown): Promise<unknown>; update(input: unknown):Promise<EvidenceRecord|null>; remove(id:string):Promise<void>; restore(id:string):Promise<EvidenceRecord|null>; archive(id:string):Promise<EvidenceRecord|null>; unarchive(id:string):Promise<EvidenceRecord|null>; createIssue(input:IssueInput):Promise<IssueRecord>; updateIssue(input:unknown):Promise<IssueRecord|null>; listIssues(request:unknown):Promise<unknown>; removeIssue(id:string):Promise<void>; restoreIssue(id:string):Promise<IssueRecord|null>; archiveIssue(id:string):Promise<IssueRecord|null>; unarchiveIssue(id:string):Promise<IssueRecord|null>; link(input:unknown):Promise<void>; updateLink(input:unknown):Promise<void>; matrix(caseId:string):Promise<IssueEvidenceRecord[]>; removeLink(issueId:string,evidenceId:string):Promise<void>; searchGlobal(query:string,limit:number):Promise<unknown>; }
export interface EvidenceFileApi {
  exportCopy(id: string): Promise<boolean>;
  drop(files: File[]): Promise<SelectedDocumentFile[]>;
  select():Promise<unknown>; add(evidenceId:string,uploadToken:string):Promise<unknown>; list(evidenceId:string):Promise<unknown>; listDeleted(evidenceId:string):Promise<unknown>; open(id:string):Promise<void>; remove(id:string):Promise<void>; restore(id:string):Promise<unknown>; }
export interface DashboardApi { get():Promise<unknown>; }
export interface SettingsApi {
  markRead(kind: 'greeting' | 'notice'): Promise<void>;
  checkUpdates(automatic: boolean): Promise<{ version: string; available: boolean } | null>;
  skipVersion(version: string): Promise<void>;
  setChecks(enabled: boolean): Promise<void>;
  openReleases(): Promise<void>;
  activity(): Promise<{ checkOnStart?: boolean; checkedAt?: number; greetingSeen?: boolean; noticeRead?: string; visits: Array<{ type: '案件' | '客户'; id: string }>; backupAt?: string }>;
  visit(input: { type: '案件' | '客户'; id: string }): Promise<void>;
  get(): Promise<AppConfiguration>; update(input: SettingsUpdateInput): Promise<AppConfiguration>; createBackup(): Promise<BackupSummary>; restoreBackup(): Promise<boolean>; }
export interface TasksApi { list(request: TaskListRequest): Promise<TaskListResult>; get(id: string): Promise<TaskRecord | null>; create(input: TaskCreateInput): Promise<TaskRecord>; createFromDraft(input: TaskCreateFromDraftInput): Promise<TaskRecord>; update(input: TaskUpdateInput): Promise<TaskRecord>; setStatus(id: string, status: TaskRecord['status']): Promise<TaskRecord>; archive(id: string): Promise<TaskRecord>; unarchive(id: string): Promise<TaskRecord>; remove(id: string): Promise<void>; restore(id: string): Promise<TaskRecord>; }
export interface TaskDraftsApi { get(input: TaskDraftGetInput): Promise<TaskDraftRecord | null>; save(input: TaskDraftSaveInput): Promise<TaskDraftRecord>; remove(input: TaskDraftRemoveInput): Promise<void>; }
export interface AiApi {
  getConfig(): Promise<AiConfigView>;
  saveConfig(input: AiConfigSaveInput): Promise<AiConfigView>;
  testConnection(input: AiConnectionTestInput): Promise<AiConnectionTestResult>;
  summaryOptions(caseId: string): Promise<SummaryOptions>;
  prepareSummary(input: SummarySelectionInput): Promise<SummaryPreviewResult>;
  generateSummary(input: SummaryGenerateInput): Promise<SummaryGenerateResult>;
  cancelSummary(requestId: string): Promise<void>;
}
export interface CalendarApi { search(query: string): Promise<CalendarEventRecord[]>; list(range: { from: string; to: string }): Promise<CalendarEventRecord[]>; create(input: CalendarEventCreateInput): Promise<CalendarEventRecord>; update(input: CalendarEventUpdateInput): Promise<CalendarEventRecord>; remove(id: string): Promise<void>; }

import type { AssistantRulesSaveInput, AssistantRulesView } from './assistant-rules';

export interface AssistantApi {
  options(input: { caseId?: string | null }): Promise<AssistantOptions>;
  send(input: AssistantStartInput): Promise<AssistantStartResult>;
  cancel(input: { requestId: string }): Promise<void>;
  history(input: AssistantHistoryInput): Promise<AssistantHistory>;
  rebuildIndex(): Promise<AssistantRebuildResult>;
  getRules(): Promise<AssistantRulesView>;
  saveRules(input: AssistantRulesSaveInput): Promise<AssistantRulesView>;
  resetRules(): Promise<AssistantRulesView>;
  onEvent(listener: (event: AssistantEvent) => void): () => void;
}

export interface UiPrefsApi {
  get(): Promise<UiPreferences>;
  update(patch: UiPreferencesPatch): Promise<UiPreferences>;
}

export interface WorkbenchApi {
  system: SystemApi;
  cases: CaseApi;
  clients: ClientApi;
  documents: DocumentApi;
  evidence: EvidenceApi;
  evidenceFiles: EvidenceFileApi;
  dashboard: DashboardApi;
  settings: SettingsApi;
  tasks: TasksApi;
  taskDrafts: TaskDraftsApi;
  ai: AiApi;
  assistant: AssistantApi;
  calendar: CalendarApi;
  uiPrefs: UiPrefsApi;
}

declare global {
  interface Window {
    lawyerWorkbench: WorkbenchApi;
  }
}

export {};
