import { ipcMain } from 'electron';
import { z } from 'zod';
import type { StartupState } from '../../shared/contracts';
import { caseCreateSchema, caseIdSchema, caseListSchema, caseStatusSchema, caseUpdateSchema } from '../../shared/cases';
import type { CaseService } from '../cases/case-service';
import { clientCreateSchema, clientIdSchema, clientListSchema, clientUpdateSchema } from '../../shared/clients';
import type { ClientService } from '../clients/client-service';
import { documentCreateSchema, documentIdSchema, documentListSchema, documentUpdateSchema } from '../../shared/documents';
import type { DocumentService } from '../documents/document-service';
import { evidenceIdSchema, evidenceInputSchema, evidenceListSchema, issueEvidenceSchema, issueIdSchema, issueInputSchema, issueListSchema } from '../../shared/evidence';
import type { EvidenceIssueService } from '../evidence/evidence-issue-service';
import type { EvidenceFileService } from '../evidence/evidence-file-service';
import { releasesPage, UpdateChecker } from '../updates';
import { APPLICATION_VERSION } from '../../shared/application-identity';
import { visitSchema, type ActivityStore } from '../storage/activity-store';
import { uiPreferencesPatchSchema } from '../../shared/ui-preferences';
import type { UiPreferencesStore } from '../storage/ui-preferences-store';
import { settingsUpdateSchema, type AppConfiguration, type BackupSummary } from '../../shared/settings';
import { calendarEventCreateSchema, calendarEventIdSchema, calendarEventUpdateSchema, calendarListSchema, taskCreateFromDraftSchema, taskCreateSchema, taskIdSchema, taskListSchema, taskStatusSchema, taskUpdateSchema } from '../../shared/tasks';
import { taskDraftGetSchema, taskDraftRemoveSchema, taskDraftSaveSchema } from '../../shared/task-drafts';
import { aiCancelSummarySchema, aiConfigSaveSchema, aiConnectionTestSchema, summaryGenerateSchema, summarySelectionSchema } from '../../shared/ai';
import type { TaskCalendarService } from '../tasks/task-calendar-service';
import type { TaskDraftService } from '../tasks/task-draft-service';
import type { DeepSeekConfigService } from '../ai/deepseek-config-service';
import type { CaseSummaryService } from '../ai/case-summary-service';
import type { AssistantOrchestrator } from '../assistant/assistant-orchestrator';

const noPayload = z.undefined();

export function registerIpcHandlers(services: { getStartupState: () => StartupState; cases: CaseService; clients: ClientService; documents: DocumentService; evidence: EvidenceIssueService; evidenceFiles: EvidenceFileService; settings: { activity: ActivityStore; get(): Promise<AppConfiguration>; update(input: z.infer<typeof settingsUpdateSchema>): Promise<AppConfiguration>; createBackup(): Promise<BackupSummary>; restoreBackup(): Promise<boolean>; }; tasks: TaskCalendarService; taskDrafts: TaskDraftService; aiConfig: DeepSeekConfigService; ai: CaseSummaryService; assistant: AssistantOrchestrator; uiPrefs: UiPreferencesStore }): void {
  ipcMain.handle('system:get-startup-state', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    return services.getStartupState();
  });
  ipcMain.handle('cases:list', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.list(caseListSchema.parse(payload));
  });
  ipcMain.handle('cases:count', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.count(caseListSchema.parse(payload));
  });
  ipcMain.handle('cases:get', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.get(caseIdSchema.parse(payload));
  });
  ipcMain.handle('cases:create', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.create(caseCreateSchema.parse(payload));
  });
  ipcMain.handle('cases:update', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.update(caseUpdateSchema.parse(payload));
  });
  ipcMain.handle('cases:set-status', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.setStatus(caseStatusSchema.parse(payload));
  });
  ipcMain.handle('cases:archive', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.archive(caseIdSchema.parse(payload));
  });
  ipcMain.handle('cases:unarchive', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.unarchive(caseIdSchema.parse(payload));
  });
  ipcMain.handle('cases:remove', async (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    await services.cases.remove(caseIdSchema.parse(payload));
  });
  ipcMain.handle('cases:restore', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.cases.restore(caseIdSchema.parse(payload));
  });
  ipcMain.handle('cases:get-dashboard', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    return services.cases.getDashboard();
  });
  ipcMain.handle('cases:get-clients', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.cases.getClients(caseIdSchema.parse(payload)); });
  ipcMain.handle('clients:list', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.clients.list(clientListSchema.parse(payload)); });
  ipcMain.handle('clients:get', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.clients.get(clientIdSchema.parse(payload)); });
  ipcMain.handle('clients:create', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.clients.create(clientCreateSchema.parse(payload)); });
  ipcMain.handle('clients:update', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.clients.update(clientUpdateSchema.parse(payload)); });
  ipcMain.handle('clients:archive', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.clients.archive(clientIdSchema.parse(payload)); });
  ipcMain.handle('clients:unarchive', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.clients.unarchive(clientIdSchema.parse(payload)); });
  ipcMain.handle('clients:remove', async (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); await services.clients.remove(clientIdSchema.parse(payload)); });
  ipcMain.handle('clients:restore', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.clients.restore(clientIdSchema.parse(payload)); });
  ipcMain.handle('clients:get-cases', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.clients.getCases(clientIdSchema.parse(payload)); });
  ipcMain.handle('clients:get-dashboard', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); noPayload.parse(payload); return services.clients.getDashboard(); });
  ipcMain.handle('documents:select-many', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    return services.documents.selectMany();
  });
  ipcMain.handle('files:drop', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    const { kind, paths } = z.object({
      kind: z.enum(['document', 'evidence']),
      paths: z.array(z.string().max(32767).regex(/^[A-Za-z]:[\\/][^:\0]+$/)).min(1).max(100)
    }).strict().parse(payload);
    return Promise.all([...new Set(paths)].map(path => kind === 'document'
      ? services.documents.prepareUpload(path) : services.evidenceFiles.prepare(path)));
  });
  ipcMain.handle('documents:export-copy', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.documents.open(documentIdSchema.parse(payload), true);
  });
  ipcMain.handle('evidence-files:export-copy', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.evidenceFiles.open(z.object({ id: z.string().uuid() }).parse(payload).id, true);
  });
  ipcMain.handle('documents:select-file', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); noPayload.parse(payload); return services.documents.selectFile(); });
  ipcMain.handle('documents:list', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.documents.list(documentListSchema.parse(payload)); });
  ipcMain.handle('documents:get', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.documents.get(documentIdSchema.parse(payload)); });
  ipcMain.handle('documents:create', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.documents.create(documentCreateSchema.parse(payload)); });
  ipcMain.handle('documents:update', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.documents.update(documentUpdateSchema.parse(payload)); });
  ipcMain.handle('documents:archive', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.documents.archive(documentIdSchema.parse(payload)); });
  ipcMain.handle('documents:unarchive', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.documents.unarchive(documentIdSchema.parse(payload)); });
  ipcMain.handle('documents:remove', async (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); await services.documents.remove(documentIdSchema.parse(payload)); });
  ipcMain.handle('documents:restore', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.documents.restore(documentIdSchema.parse(payload)); });
  ipcMain.handle('documents:open', async (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); await services.documents.open(documentIdSchema.parse(payload)); });
  ipcMain.handle('documents:read-content', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.documents.readContent(documentIdSchema.parse(payload)); });
  ipcMain.handle('evidence:create', (e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.createEvidence(evidenceInputSchema.parse(p));});
  ipcMain.handle('evidence:update', (e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.updateEvidence(p);});
  ipcMain.handle('evidence:list', (e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.listEvidence(evidenceListSchema.parse(p));});
  ipcMain.handle('evidence:search-global',(e,p)=>{assertAllowedSender(e.senderFrame?.url);const x=z.object({query:z.string().trim().max(200),limit:z.number().int().min(1).max(50)}).parse(p);return services.evidence.searchGlobal(x.query,x.limit);});
  ipcMain.handle('evidence:remove', async(e,p)=>{assertAllowedSender(e.senderFrame?.url);await services.evidence.removeEvidence(evidenceIdSchema.parse(p));});
  ipcMain.handle('evidence:restore',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.restoreEvidence(evidenceIdSchema.parse(p));});
  ipcMain.handle('evidence:archive',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.archiveEvidence(evidenceIdSchema.parse(p));});
  ipcMain.handle('evidence:unarchive',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.unarchiveEvidence(evidenceIdSchema.parse(p));});
  ipcMain.handle('issues:create',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.createIssue(issueInputSchema.parse(p));});
  ipcMain.handle('issues:update',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.updateIssue(p);});
  ipcMain.handle('issues:list',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.listIssues(issueListSchema.parse(p));});
  ipcMain.handle('issues:remove',async(e,p)=>{assertAllowedSender(e.senderFrame?.url);await services.evidence.removeIssue(issueIdSchema.parse(p));});
  ipcMain.handle('issues:restore',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.restoreIssue(issueIdSchema.parse(p));});
  ipcMain.handle('issues:archive',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.archiveIssue(issueIdSchema.parse(p));});
  ipcMain.handle('issues:unarchive',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.unarchiveIssue(issueIdSchema.parse(p));});
  ipcMain.handle('issue-evidence:create',async(e,p)=>{assertAllowedSender(e.senderFrame?.url);await services.evidence.link(issueEvidenceSchema.parse(p));});
  ipcMain.handle('issue-evidence:update',async(e,p)=>{assertAllowedSender(e.senderFrame?.url);await services.evidence.updateLink(issueEvidenceSchema.parse(p));});
  ipcMain.handle('issue-evidence:remove',async(e,p)=>{assertAllowedSender(e.senderFrame?.url);const x=z.object({issueId:z.string().uuid(),evidenceId:z.string().uuid()}).parse(p);await services.evidence.removeLink(x.issueId,x.evidenceId);});
  ipcMain.handle('issue-evidence:list',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidence.matrix(z.object({caseId:z.string().uuid()}).parse(p).caseId);});
  ipcMain.handle('evidence-files:select',(e,p)=>{assertAllowedSender(e.senderFrame?.url);noPayload.parse(p);return services.evidenceFiles.selectFile();});
  ipcMain.handle('evidence-files:add',(e,p)=>{assertAllowedSender(e.senderFrame?.url);const x=z.object({evidenceId:z.string().uuid(),uploadToken:z.string().uuid()}).parse(p);return services.evidenceFiles.add(x.evidenceId,x.uploadToken);});
  ipcMain.handle('evidence-files:list',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidenceFiles.list(z.object({evidenceId:z.string().uuid()}).parse(p).evidenceId);});
  ipcMain.handle('evidence-files:list-deleted',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidenceFiles.listDeleted(z.object({evidenceId:z.string().uuid()}).parse(p).evidenceId);});
  ipcMain.handle('evidence-files:open',async(e,p)=>{assertAllowedSender(e.senderFrame?.url);await services.evidenceFiles.open(z.object({id:z.string().uuid()}).parse(p).id);});
  ipcMain.handle('evidence-files:remove',async(e,p)=>{assertAllowedSender(e.senderFrame?.url);await services.evidenceFiles.remove(z.object({id:z.string().uuid()}).parse(p).id);});
  ipcMain.handle('evidence-files:restore',(e,p)=>{assertAllowedSender(e.senderFrame?.url);return services.evidenceFiles.restore(z.object({id:z.string().uuid()}).parse(p).id);});
  ipcMain.handle('dashboard:get',(e,p)=>{assertAllowedSender(e.senderFrame?.url);noPayload.parse(p);return services.evidence.getDashboard();});
  const updates = new UpdateChecker(services.settings.activity);
  ipcMain.handle('updates:check', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return updates.check(z.boolean().parse(payload));
  });
  ipcMain.handle('updates:skip', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.settings.activity.skipVersion(z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/).parse(payload));
  });
  ipcMain.handle('updates:enable', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.settings.activity.setChecks(z.boolean().parse(payload));
  });
  ipcMain.handle('updates:open', async (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    const { shell } = await import('electron');
    await shell.openExternal(releasesPage);
  });
  ipcMain.handle('activity:read', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.settings.activity.markRead(z.enum(['greeting', 'notice']).parse(payload), APPLICATION_VERSION);
  });
  ipcMain.handle('activity:get', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    return services.settings.activity.get();
  });
  ipcMain.handle('activity:visit', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.settings.activity.recordVisit(visitSchema.parse(payload));
  });
  ipcMain.handle('settings:get', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); noPayload.parse(payload); return services.settings.get(); });
  ipcMain.handle('settings:update', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.settings.update(settingsUpdateSchema.parse(payload)); });
  ipcMain.handle('settings:restore-backup', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    return services.settings.restoreBackup();
  });
  ipcMain.handle('settings:create-backup', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); noPayload.parse(payload); return services.settings.createBackup(); });
  ipcMain.handle('ui-prefs:get', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); noPayload.parse(payload); return services.uiPrefs.get(); });
  ipcMain.handle('ui-prefs:update', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.uiPrefs.update(uiPreferencesPatchSchema.parse(payload)); });
  ipcMain.handle('tasks:list', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.listTasks(taskListSchema.parse(payload)); });
  ipcMain.handle('tasks:get', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.getTask(taskIdSchema.parse(payload)); });
  ipcMain.handle('tasks:create', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.createTask(taskCreateSchema.parse(payload)); });
  ipcMain.handle('tasks:create-from-draft', async (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    const input = taskCreateFromDraftSchema.parse(payload);
    await services.taskDrafts.ensureLegacyMigrated();
    return services.tasks.createTaskFromDraft(input);
  });
  ipcMain.handle('task-drafts:get', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.taskDrafts.get(taskDraftGetSchema.parse(payload)); });
  ipcMain.handle('task-drafts:save', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.taskDrafts.save(taskDraftSaveSchema.parse(payload)); });
  ipcMain.handle('task-drafts:remove', async (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); await services.taskDrafts.remove(taskDraftRemoveSchema.parse(payload)); });
  ipcMain.handle('ai:get-config', (event) => { assertAllowedSender(event.senderFrame?.url); return services.aiConfig.getPublicConfig(); });
  ipcMain.handle('ai:save-config', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.aiConfig.save(aiConfigSaveSchema.parse(payload)); });
  ipcMain.handle('ai:test-connection', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.aiConfig.testConnection(aiConnectionTestSchema.parse(payload)); });
  ipcMain.handle('ai:summary-options', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.ai.getOptions(payload); });
  ipcMain.handle('ai:prepare-summary', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.ai.prepareSummary(summarySelectionSchema.parse(payload)); });
  ipcMain.handle('ai:generate-summary', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.ai.generateSummary(summaryGenerateSchema.parse(payload)); });
  ipcMain.handle('ai:cancel-summary', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); services.ai.cancelSummary(aiCancelSummarySchema.parse(payload)); });
  ipcMain.handle('assistant:options', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.assistant.getOptions(payload);
  });
  ipcMain.handle('assistant:send', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.assistant.send(payload, (assistantEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send('assistant:event', assistantEvent);
    });
  });
  ipcMain.handle('assistant:cancel', async (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    await services.assistant.cancel(payload);
  });
  ipcMain.handle('assistant:history', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.assistant.getHistory(payload);
  });
  ipcMain.handle('assistant:rebuild-index', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    return services.assistant.rebuildIndex();
  });
  ipcMain.handle('assistant:get-rules', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    return services.assistant.getRules();
  });
  ipcMain.handle('assistant:save-rules', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.assistant.saveRules(payload);
  });
  ipcMain.handle('assistant:reset-rules', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    noPayload.parse(payload);
    return services.assistant.resetRules();
  });
  ipcMain.handle('tasks:update', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.updateTask(taskUpdateSchema.parse(payload)); });
  ipcMain.handle('tasks:set-status', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.setTaskStatus(taskStatusSchema.parse(payload)); });
  ipcMain.handle('tasks:archive', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.archiveTask(taskIdSchema.parse(payload)); });
  ipcMain.handle('tasks:unarchive', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.unarchiveTask(taskIdSchema.parse(payload)); });
  ipcMain.handle('tasks:remove', async (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); await services.tasks.removeTask(taskIdSchema.parse(payload)); });
  ipcMain.handle('tasks:restore', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.restoreTask(taskIdSchema.parse(payload)); });
  ipcMain.handle('calendar:search', (event, payload: unknown) => {
    assertAllowedSender(event.senderFrame?.url);
    return services.tasks.searchEvents(z.string().trim().min(1).max(200).parse(payload));
  });
  ipcMain.handle('calendar:list', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.listCalendar(calendarListSchema.parse(payload)); });
  ipcMain.handle('calendar:create', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.createEvent(calendarEventCreateSchema.parse(payload)); });
  ipcMain.handle('calendar:update', (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); return services.tasks.updateEvent(calendarEventUpdateSchema.parse(payload)); });
  ipcMain.handle('calendar:remove', async (event, payload: unknown) => { assertAllowedSender(event.senderFrame?.url); await services.tasks.removeEvent(calendarEventIdSchema.parse(payload)); });
}

export function assertAllowedSender(url: string | undefined): void {
  if (!url || !isAllowedRenderer(url)) {
    throw new Error('未授权的界面请求。');
  }
}

function isAllowedRenderer(url: string): boolean {
  return url.startsWith('http://127.0.0.1:5173') || url.startsWith('file:');
}
