import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { WorkbenchApi } from '../shared/contracts';

const api: WorkbenchApi = {
  system: {
    getStartupState: () => ipcRenderer.invoke('system:get-startup-state', undefined),
    onCloseRequested: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: { requestId: number }) => listener(payload);
      ipcRenderer.on('system:close-request', handler);
      return () => ipcRenderer.removeListener('system:close-request', handler);
    },
    respondToClose: (requestId, state) => ipcRenderer.send('system:close-response', { requestId, state })
  },
  cases: {
    list: (request) => ipcRenderer.invoke('cases:list', request),
    count: (request) => ipcRenderer.invoke('cases:count', request),
    get: (id) => ipcRenderer.invoke('cases:get', { id }),
    create: (input) => ipcRenderer.invoke('cases:create', input),
    update: (input) => ipcRenderer.invoke('cases:update', input),
    setStatus: (id, status) => ipcRenderer.invoke('cases:set-status', { id, status }),
    archive: (id) => ipcRenderer.invoke('cases:archive', { id }),
    unarchive: (id) => ipcRenderer.invoke('cases:unarchive', { id }),
    remove: (id) => ipcRenderer.invoke('cases:remove', { id }),
    restore: (id) => ipcRenderer.invoke('cases:restore', { id }),
    getDashboard: () => ipcRenderer.invoke('cases:get-dashboard', undefined),
    getClients: (id) => ipcRenderer.invoke('cases:get-clients', { id })
  },
  clients: {
    list: (request) => ipcRenderer.invoke('clients:list', request),
    get: (id) => ipcRenderer.invoke('clients:get', { id }),
    create: (input) => ipcRenderer.invoke('clients:create', input),
    update: (input) => ipcRenderer.invoke('clients:update', input),
    archive: (id) => ipcRenderer.invoke('clients:archive', { id }),
    unarchive: (id) => ipcRenderer.invoke('clients:unarchive', { id }),
    remove: (id) => ipcRenderer.invoke('clients:remove', { id }),
    restore: (id) => ipcRenderer.invoke('clients:restore', { id }),
    getCases: (id) => ipcRenderer.invoke('clients:get-cases', { id }),
    getDashboard: () => ipcRenderer.invoke('clients:get-dashboard', undefined)
  },
  documents: {
    selectMany: () => ipcRenderer.invoke('documents:select-many', undefined),
    exportCopy: id => ipcRenderer.invoke('documents:export-copy', { id }),
    drop: files => ipcRenderer.invoke('files:drop', { kind: 'document', paths: files.map(file => webUtils.getPathForFile(file)) }),
    readContent: id => ipcRenderer.invoke('documents:read-content', { id }),
    selectFile: () => ipcRenderer.invoke('documents:select-file', undefined), list: (request) => ipcRenderer.invoke('documents:list', request), get: (id) => ipcRenderer.invoke('documents:get', { id }), create: (input) => ipcRenderer.invoke('documents:create', input), update: (input) => ipcRenderer.invoke('documents:update', input), archive: (id) => ipcRenderer.invoke('documents:archive', { id }), unarchive: (id) => ipcRenderer.invoke('documents:unarchive', { id }), remove: (id) => ipcRenderer.invoke('documents:remove', { id }), restore: (id) => ipcRenderer.invoke('documents:restore', { id }), open: (id) => ipcRenderer.invoke('documents:open', { id })
  },
  evidence: {
    create: (input) => ipcRenderer.invoke('evidence:create', input), list: (request) => ipcRenderer.invoke('evidence:list', request), update: (input) => ipcRenderer.invoke('evidence:update', input), remove: (id) => ipcRenderer.invoke('evidence:remove', { id }), restore: (id) => ipcRenderer.invoke('evidence:restore', { id }), archive: (id) => ipcRenderer.invoke('evidence:archive', { id }), unarchive: (id) => ipcRenderer.invoke('evidence:unarchive', { id }), createIssue: (input) => ipcRenderer.invoke('issues:create', input), updateIssue: (input) => ipcRenderer.invoke('issues:update', input), listIssues: (request) => ipcRenderer.invoke('issues:list', request), removeIssue: (id) => ipcRenderer.invoke('issues:remove', { id }), restoreIssue: (id) => ipcRenderer.invoke('issues:restore', { id }), archiveIssue: (id) => ipcRenderer.invoke('issues:archive', { id }), unarchiveIssue: (id) => ipcRenderer.invoke('issues:unarchive', { id }), link: (input) => ipcRenderer.invoke('issue-evidence:create', input), updateLink: (input) => ipcRenderer.invoke('issue-evidence:update', input), matrix: (caseId) => ipcRenderer.invoke('issue-evidence:list', { caseId }), removeLink: (issueId,evidenceId) => ipcRenderer.invoke('issue-evidence:remove', { issueId, evidenceId }), searchGlobal: (query,limit) => ipcRenderer.invoke('evidence:search-global', { query, limit })
  },
  evidenceFiles: {
    exportCopy: id => ipcRenderer.invoke('evidence-files:export-copy', { id }),
    drop: files => ipcRenderer.invoke('files:drop', { kind: 'evidence', paths: files.map(file => webUtils.getPathForFile(file)) }),
    select: () => ipcRenderer.invoke('evidence-files:select', undefined), add: (evidenceId, uploadToken) => ipcRenderer.invoke('evidence-files:add', { evidenceId, uploadToken }), list: (evidenceId) => ipcRenderer.invoke('evidence-files:list', { evidenceId }), listDeleted: (evidenceId) => ipcRenderer.invoke('evidence-files:list-deleted', { evidenceId }), open: (id) => ipcRenderer.invoke('evidence-files:open', { id }), remove: (id) => ipcRenderer.invoke('evidence-files:remove', { id }), restore: (id) => ipcRenderer.invoke('evidence-files:restore', { id })
  },
  dashboard: {
    get: () => ipcRenderer.invoke('dashboard:get', undefined)
  },
  settings: {
    checkUpdates: automatic => ipcRenderer.invoke('updates:check', automatic),
    skipVersion: version => ipcRenderer.invoke('updates:skip', version),
    setChecks: enabled => ipcRenderer.invoke('updates:enable', enabled),
    openReleases: () => ipcRenderer.invoke('updates:open', undefined),
    markRead: kind => ipcRenderer.invoke('activity:read', kind),
    activity: () => ipcRenderer.invoke('activity:get', undefined),
    visit: input => ipcRenderer.invoke('activity:visit', input),
    get: () => ipcRenderer.invoke('settings:get', undefined),
    update: (input) => ipcRenderer.invoke('settings:update', input),
    restoreBackup: () => ipcRenderer.invoke('settings:restore-backup', undefined),
    createBackup: () => ipcRenderer.invoke('settings:create-backup', undefined)
  },
  tasks: {
    list: (request) => ipcRenderer.invoke('tasks:list', request),
    get: (id) => ipcRenderer.invoke('tasks:get', { id }),
    create: (input) => ipcRenderer.invoke('tasks:create', input),
    createFromDraft: (input) => ipcRenderer.invoke('tasks:create-from-draft', input),
    update: (input) => ipcRenderer.invoke('tasks:update', input),
    setStatus: (id, status) => ipcRenderer.invoke('tasks:set-status', { id, status }),
    archive: (id) => ipcRenderer.invoke('tasks:archive', { id }),
    unarchive: (id) => ipcRenderer.invoke('tasks:unarchive', { id }),
    remove: (id) => ipcRenderer.invoke('tasks:remove', { id }),
    restore: (id) => ipcRenderer.invoke('tasks:restore', { id })
  },
  taskDrafts: {
    get: (input) => ipcRenderer.invoke('task-drafts:get', input),
    save: (input) => ipcRenderer.invoke('task-drafts:save', input),
    remove: (input) => ipcRenderer.invoke('task-drafts:remove', input)
  },
  ai: {
    getConfig: () => ipcRenderer.invoke('ai:get-config'),
    saveConfig: (input) => ipcRenderer.invoke('ai:save-config', input),
    testConnection: (input) => ipcRenderer.invoke('ai:test-connection', input),
    summaryOptions: (caseId) => ipcRenderer.invoke('ai:summary-options', { caseId }),
    prepareSummary: (input) => ipcRenderer.invoke('ai:prepare-summary', input),
    generateSummary: (input) => ipcRenderer.invoke('ai:generate-summary', input),
    cancelSummary: (requestId) => ipcRenderer.invoke('ai:cancel-summary', { requestId })
  },
  assistant: {
    options: (input) => ipcRenderer.invoke('assistant:options', input),
    send: (input) => ipcRenderer.invoke('assistant:send', input),
    cancel: (input) => ipcRenderer.invoke('assistant:cancel', input),
    history: (input) => ipcRenderer.invoke('assistant:history', input),
    rebuildIndex: () => ipcRenderer.invoke('assistant:rebuild-index', undefined),
    getRules: () => ipcRenderer.invoke('assistant:get-rules', undefined),
    saveRules: (input) => ipcRenderer.invoke('assistant:save-rules', input),
    resetRules: () => ipcRenderer.invoke('assistant:reset-rules', undefined),
    onEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof listener>[0]) => listener(payload);
      ipcRenderer.on('assistant:event', handler);
      return () => ipcRenderer.removeListener('assistant:event', handler);
    }
  },
  calendar: {
    search: (query) => ipcRenderer.invoke('calendar:search', query),
    list: (range) => ipcRenderer.invoke('calendar:list', range),
    create: (input) => ipcRenderer.invoke('calendar:create', input),
    update: (input) => ipcRenderer.invoke('calendar:update', input),
    remove: (id) => ipcRenderer.invoke('calendar:remove', { id })
  },
  uiPrefs: {
    get: () => ipcRenderer.invoke('ui-prefs:get', undefined),
    update: (patch) => ipcRenderer.invoke('ui-prefs:update', patch)
  }
};

contextBridge.exposeInMainWorld('lawyerWorkbench', Object.freeze(api));
