import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaseService } from '../cases/case-service';
import { DatabaseConnection } from '../database/database-connection';
import { LocalFileStorageService } from '../storage/file-storage-service';
import { StorageMutationJournal } from '../storage/storage-mutation-journal';
import { WorkspaceMaintenanceGate } from '../storage/workspace-maintenance-gate';
import { WorkspaceMutationCoordinator } from '../storage/workspace-mutation-coordinator';
import { EvidenceFileService } from './evidence-file-service';
import { EvidenceIssueService } from './evidence-issue-service';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const caseInput = { caseName: '证据附件案件', caseNumber: null, caseType: '民事', status: '审理中' as const, court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null, primaryClientId: null };

describe('EvidenceFileService', () => {
  it('persists metadata and maintains file/trash consistency across reopen', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-evidence-file-')); roots.push(root);
    const dbPath = join(root, 'data', 'workbench.db'); const gate = new WorkspaceMaintenanceGate(); const db = new DatabaseConnection(dbPath, undefined, undefined, gate); await db.initialize();
    const evidence = new EvidenceIssueService(db); const record = await new CaseService(db).create(caseInput);
    const item = await evidence.createEvidence({ caseId: record.id, title: '聊天截图', evidenceType: '电子数据', source: null, description: null, obtainedDate: null, status: '待整理', authenticityStatus: '未审查', relevanceStatus: '未评价', admissibilityStatus: '未评价', notes: null });
    const source = join(root, 'chat.txt'); const contents = Buffer.from('local evidence file'); await writeFile(source, contents);
    const files = new LocalFileStorageService(join(root, 'files'), undefined, gate); const journal = new StorageMutationJournal(join(root, '.maintenance')); const mutations = new WorkspaceMutationCoordinator(workspaceId, db, files, journal); const service = new EvidenceFileService(db, files, mutations); const upload = await service.prepare(source); const added = await service.add(item.id, upload.uploadToken);
    expect(await files.exists((await db.read((tx) => tx.select<{ storage_key: string }>('SELECT storage_key FROM evidence_files WHERE id=?', [added!.id])[0]))!.storage_key)).toBe(true);
    await db.close(); const reopened = new DatabaseConnection(dbPath, undefined, undefined, gate); await reopened.initialize(); const reopenedMutations = new WorkspaceMutationCoordinator(workspaceId, reopened, files, journal); const reopenedService = new EvidenceFileService(reopened, files, reopenedMutations); const persisted = await reopenedService.list(item.id); expect(persisted).toHaveLength(1); expect(persisted[0].sha256).toBe(createHash('sha256').update(contents).digest('hex'));
    await reopenedService.remove(persisted[0].id); expect(await reopenedService.list(item.id)).toHaveLength(0); expect(await reopenedService.listDeleted(item.id)).toHaveLength(1); await reopenedService.restore(persisted[0].id); expect(await reopenedService.list(item.id)).toHaveLength(1); await reopened.close();
  });
});

const workspaceId = '4e4d1544-44e1-47e5-b46f-7a3fded1e467';
