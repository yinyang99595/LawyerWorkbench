import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { recoverPendingRestore } from './storage/restore-swap';
import { runRestoreDialog, backupFailureMessage } from './storage/backup-dialog';
import { dirname, join } from 'node:path';
import { AppConfigurationStore, getConfigurationPath } from './config/app-configuration';
import { DatabaseConnection } from './database/database-connection';
import { SchemaVersionPolicy } from './database/schema-version-policy';
import { CaseService } from './cases/case-service';
import { ClientService } from './clients/client-service';
import { DocumentService } from './documents/document-service';
import { EvidenceIssueService } from './evidence/evidence-issue-service';
import { EvidenceFileService } from './evidence/evidence-file-service';
import { TaskCalendarService } from './tasks/task-calendar-service';
import { TaskDraftService } from './tasks/task-draft-service';
import { DeepSeekConfigService } from './ai/deepseek-config-service';
import { CaseSummaryService } from './ai/case-summary-service';
import { SearchIndexService } from './assistant/search-index-service';
import { RetrievalService } from './assistant/retrieval-service';
import { ToolRegistry } from './assistant/tool-registry';
import { AssistantOrchestrator } from './assistant/assistant-orchestrator';
import { assertAllowedSender, registerIpcHandlers } from './ipc/register-ipc-handlers';
import { WindowCloseCoordinator } from './window-close-coordinator';
import { registerWindowCloseResponseRouter } from './window-close-ipc-router';
import { ApplicationShutdownCoordinator, type ShutdownResources } from './application-shutdown-coordinator';
import { ApplicationLogger } from './logging/logger';
import { ensureApplicationDirectories } from './storage/data-directories';
import { LocalFileStorageService } from './storage/file-storage-service';
import { cleanupPreviews } from './storage/file-copy';
import { ActivityStore } from './storage/activity-store';
import { UiPreferencesStore } from './storage/ui-preferences-store';
import { BackupService } from './storage/backup-service';
import { getManifestSchemaVersion } from './storage/backup-format';
import { DataRootResolver, defaultHistoricalDataPaths, defaultLocatorPath, type DataRootResolution } from './storage/data-root-resolver';
import { WorkspaceIdentityStore } from './storage/workspace-identity';
import { WindowsWorkspacePathSafety } from './storage/workspace-path-safety';
import { WorkspaceInUseError, WorkspaceProcessLock } from './storage/workspace-process-lock';
import { WorkspaceMaintenanceGate } from './storage/workspace-maintenance-gate';
import { StorageMutationJournal } from './storage/storage-mutation-journal';
import { WorkspaceMutationCoordinator } from './storage/workspace-mutation-coordinator';
import type { AppConfiguration, BackupSummary, SettingsUpdateInput } from '../shared/settings';
import { APPLICATION_NAME, type StartupState } from '../shared/contracts';
import { assertRuntimePackageName, type WorkspaceEnvironment } from '../shared/application-identity';

let mainWindow: BrowserWindow | undefined;
let database: DatabaseConnection | undefined;
let logger: ApplicationLogger | undefined;
let caseService: CaseService | undefined;
let clientService: ClientService | undefined;
let documentService: DocumentService | undefined;
let evidenceService: EvidenceIssueService | undefined;
let evidenceFileService: EvidenceFileService | undefined;
let settingsService: SettingsService | undefined;
let taskCalendarService: TaskCalendarService | undefined;
let taskDraftService: TaskDraftService | undefined;
let aiConfigService: DeepSeekConfigService | undefined;
let caseSummaryService: CaseSummaryService | undefined;
let searchIndexService: SearchIndexService | undefined;
let assistantService: AssistantOrchestrator | undefined;
let uiPreferencesStore: UiPreferencesStore | undefined;
let workspaceProcessLock: WorkspaceProcessLock | undefined;
let workspaceMaintenanceGate: WorkspaceMaintenanceGate | undefined;
let shutdownComplete = false;
let windowCloseCoordinator: WindowCloseCoordinator | undefined;
let shutdownCoordinator: ApplicationShutdownCoordinator | undefined;
let unregisterCloseResponseRouter: (() => void) | undefined;

async function bootstrap(): Promise<StartupState> {
  const environment: WorkspaceEnvironment = app.isPackaged ? 'production' : 'development';
  assertRuntimeIdentity(environment);
  const appDataPath = app.getPath('appData');
  const currentUserDataPath = environment === 'production'
    ? app.getPath('userData')
    : join(appDataPath, 'PersonalLawyerWorkbench-Development');
  const identityStore = new WorkspaceIdentityStore();
  const resolver = new DataRootResolver({
    environment,
    currentUserDataPath,
    locatorPath: defaultLocatorPath(appDataPath, environment),
    historicalDataPaths: environment === 'production'
      ? defaultHistoricalDataPaths(appDataPath)
      : [],
    overridePath: process.env.PLW_DATA_DIR,
    identityStore,
    pathSafety: new WindowsWorkspacePathSafety(dirname(app.getPath('exe')))
  });
  let resolution = await resolver.resolve();
  const schemaVersionPolicy = new SchemaVersionPolicy();
  if (resolution.status === 'confirmation-required') {
    await schemaVersionPolicy.inspect(join(resolution.dataRoot, 'data', 'workbench.db'));
    await confirmWorkspaceResolution(resolution, environment);
    resolution = await resolver.confirm(resolution);
  }
  const dataRoot = resolution.dataRoot;
  workspaceProcessLock = await WorkspaceProcessLock.acquire({
    dataRoot,
    workspaceId: resolution.identity.workspaceId,
    environment
  });
  const maintenanceGate = new WorkspaceMaintenanceGate();
  workspaceMaintenanceGate = maintenanceGate;
  return maintenanceGate.withExclusive(async () => {
    await recoverPendingRestore(dataRoot);
    await schemaVersionPolicy.inspect(join(dataRoot, 'data', 'workbench.db'), resolution.identity);
    const directories = await ensureApplicationDirectories(dataRoot);
    logger = new ApplicationLogger(directories.logs);
    await logger.write('info', 'application_bootstrap_started');

    await cleanupPreviews(dataRoot).catch(() => undefined);
    const fileStorage = new LocalFileStorageService(directories.files, logger, maintenanceGate);
    database = new DatabaseConnection(join(directories.database, 'workbench.db'), undefined, logger, maintenanceGate);
    const mutations = new WorkspaceMutationCoordinator(
      resolution.identity.workspaceId,
      database,
      fileStorage,
      new StorageMutationJournal(join(directories.root, '.maintenance'))
    );
    await mutations.recoverPending(join(directories.database, 'workbench.db'));
    const databaseSchemaVersion = await database.initialize();
    await identityStore.updateMarkerVersions(dataRoot, databaseSchemaVersion);
    const configuration = new AppConfigurationStore(getConfigurationPath(directories.root), maintenanceGate);
    await configuration.load();
    caseService = new CaseService(database, logger);
    clientService = new ClientService(database, logger);
    documentService = new DocumentService(database, fileStorage, mutations, logger);
    evidenceService = new EvidenceIssueService(database);
    evidenceFileService = new EvidenceFileService(database, fileStorage, mutations);
    const activity = new ActivityStore(dataRoot, maintenanceGate);
    settingsService = new SettingsService(
      configuration,
      new BackupService(directories.root, database, logger, maintenanceGate, { files: fileStorage, published: at => activity.backup(at) }),
      join(directories.root, 'backups'), activity
    );
    taskCalendarService = new TaskCalendarService(database);
    uiPreferencesStore = new UiPreferencesStore(directories.root, maintenanceGate);
    taskDraftService = new TaskDraftService(database, uiPreferencesStore);
    await taskDraftService.ensureLegacyMigrated().catch(async (error) => {
      await logger?.write('error', 'task_draft_migration_failed', error instanceof Error ? error.message : 'unknown_error');
    });
    searchIndexService = new SearchIndexService(database, fileStorage, logger);
    await searchIndexService.ensureInitialized().catch(async (error) => {
      await logger?.write('error', 'search_index_initialization_failed', error instanceof Error ? error.message : 'unknown_error');
    });
    aiConfigService = new DeepSeekConfigService(directories.root, maintenanceGate);
    caseSummaryService = new CaseSummaryService(aiConfigService, caseService, documentService, evidenceService, undefined, undefined, logger);
    const retrievalService = new RetrievalService(database, searchIndexService);
    const toolRegistry = new ToolRegistry(retrievalService, database, logger);
    assistantService = new AssistantOrchestrator(database, searchIndexService, retrievalService, toolRegistry, aiConfigService, logger);
    await logger.write('info', 'application_bootstrap_completed');

    return { applicationName: APPLICATION_NAME, dataDirectory: directories.root, databaseSchemaVersion };
  });
}

function createWindow(startupState: StartupState): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: APPLICATION_NAME,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true
    }
  });

  if (!caseService || !clientService || !documentService || !evidenceService || !evidenceFileService || !settingsService || !taskCalendarService || !taskDraftService || !aiConfigService || !caseSummaryService || !assistantService || !uiPreferencesStore) {
    throw new Error('领域服务未初始化。');
  }
  registerIpcHandlers({ getStartupState: () => startupState, cases: caseService, clients: clientService, documents: documentService, evidence: evidenceService, evidenceFiles: evidenceFileService, settings: settingsService, tasks: taskCalendarService, taskDrafts: taskDraftService, aiConfig: aiConfigService, ai: caseSummaryService, assistant: assistantService, uiPrefs: uiPreferencesStore });
  registerCloseResponseRouter();
  windowCloseCoordinator = new WindowCloseCoordinator(mainWindow, dialog, 3_000, () => shutdownCoordinator?.cancelQuitRequest());
  windowCloseCoordinator.install();
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.once('closed', () => {
    windowCloseCoordinator?.dispose();
    windowCloseCoordinator = undefined;
    mainWindow = undefined;
    shutdownCoordinator?.handleWindowClosed();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('http://127.0.0.1:5173') && !url.startsWith('file:')) {
      event.preventDefault();
    }
  });

  const developmentUrl = process.env.VITE_DEV_SERVER_URL ?? 'http://127.0.0.1:5173';
  if (app.isPackaged) {
    void mainWindow.loadFile(join(__dirname, '../../dist/index.html'));
  } else {
    void mainWindow.loadURL(developmentUrl);
  }
}

function registerGlobalErrorHandlers(): void {
  const reportFatalError = (error: unknown) => {
    const detail = error instanceof Error ? error.message : 'unknown_error';
    void logger?.write('error', 'unhandled_process_error', detail);
    void dialog.showErrorBox(APPLICATION_NAME, '应用遇到意外问题。请重新启动；若问题持续，请查看本地日志。');
  };

  process.on('uncaughtException', reportFatalError);
  process.on('unhandledRejection', reportFatalError);
}

app.whenReady().then(async () => {
  try {
    const startupState = await bootstrap();
    registerGlobalErrorHandlers();
    shutdownCoordinator = new ApplicationShutdownCoordinator(() => mainWindow, createShutdownResources(), () => app.quit());
    createWindow(startupState);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow(startupState);
      }
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown_error';
    await logger?.write('error', 'application_initialization_failed', detail);
    await closePersistentResources();
    shutdownComplete = true;
    dialog.showErrorBox(APPLICATION_NAME, startupErrorMessage(error));
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (shutdownCoordinator) {
    shutdownCoordinator.handleBeforeQuit(event);
    return;
  }
  if (!shutdownComplete) {
    event.preventDefault();
    shutdownComplete = true;
    void closePersistentResources().finally(() => app.quit());
  }
});

function registerCloseResponseRouter(): void {
  if (unregisterCloseResponseRouter) return;
  unregisterCloseResponseRouter = registerWindowCloseResponseRouter({
    ipcMain,
    getCurrentWindow: () => mainWindow,
    getCoordinator: () => windowCloseCoordinator,
    assertAllowedSender
  });
}

async function confirmWorkspaceResolution(
  resolution: Extract<DataRootResolution, { status: 'confirmation-required' }>,
  environment: WorkspaceEnvironment
): Promise<void> {
  const action = resolution.action === 'initialize' ? '初始化新的空白工作区' : '采用发现的现有工作区';
  const environmentName = { production: '正式', development: '开发', test: '测试' }[environment];
  const result = await dialog.showMessageBox({
    type: 'warning',
    title: '确认本地数据工作区',
    message: `${action}？`,
    detail: `环境：${environmentName}\n路径：${resolution.dataRoot}\n程序不会移动、覆盖或合并其他目录中的数据。`,
    buttons: ['退出', '确认'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  if (result.response !== 1) {
    throw new Error('用户取消了工作区确认。');
  }
}

async function closePersistentResources(): Promise<void> {
  const resources = createShutdownResources();
  resources.beginDraining();
  await resources.waitForIdle();
  try { await resources.closeDatabase(); } finally { await resources.releaseWorkspaceLock(); }
}

function createShutdownResources(): ShutdownResources {
  return {
    beginDraining: () => workspaceMaintenanceGate?.beginDraining(),
    waitForIdle: async () => { await workspaceMaintenanceGate?.waitForIdle(); },
    closeDatabase: async () => { await database?.close(); database = undefined; },
    releaseWorkspaceLock: async () => {
      await workspaceProcessLock?.release();
      workspaceProcessLock = undefined;
      workspaceMaintenanceGate = undefined;
    }
  };
}

function assertRuntimeIdentity(environment: WorkspaceEnvironment): void {
  assertRuntimePackageName(environment, app.getName());
}

function startupErrorMessage(error: unknown): string {
  if (error instanceof WorkspaceInUseError) {
    return `${error.message}\n请关闭使用该工作区的其他实例后重试。`;
  }
  if (error instanceof Error) {
    return `初始化本地工作区失败：${error.message}`;
  }
  return '初始化本地工作区失败。请检查数据目录权限后重新启动。';
}

class SettingsService {
  public constructor(private readonly configuration: AppConfigurationStore, private readonly backups: BackupService, private readonly backupFolder: string, public readonly activity: ActivityStore) {}

  private busy = false;

  public async restoreBackup(): Promise<boolean> {
    if (!mainWindow || this.busy) throw new Error('已有数据操作正在进行，请稍后重试。');
    this.busy = true;
    try {
      return await runRestoreDialog(mainWindow, dialog, this.backups, this.backupFolder, () => app.quit());
    } finally {
      this.busy = false;
    }
  }

  public get(): Promise<AppConfiguration> {
    return this.configuration.load();
  }

  public async update(input: SettingsUpdateInput): Promise<AppConfiguration> {
    return this.configuration.update((current) => ({ ...current, ...input }));
  }

  public async createBackup(): Promise<BackupSummary> {
    if (this.busy) throw new Error('已有数据操作正在进行，请稍后重试。');
    this.busy = true;
    try {
      const backup = await this.backups.createBackup();
      return { createdAt: new Date().toISOString(), databaseSchemaVersion: getManifestSchemaVersion(backup.manifest), entryCount: backup.manifest.entries.length };
    } catch (error) {
      throw new Error(backupFailureMessage(error));
    } finally {
      this.busy = false;
    }
  }
}
