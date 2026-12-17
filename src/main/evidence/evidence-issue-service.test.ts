import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CaseService } from "../cases/case-service";
import { DatabaseConnection } from "../database/database-connection";
import { EvidenceIssueService } from "./evidence-issue-service";
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});
const caseInput = {
  caseName: "证据案件",
  caseNumber: null,
  caseType: "民事",
  status: "审理中" as const,
  court: null,
  judge: null,
  filingDate: null,
  hearingDate: null,
  amount: null,
  description: null,
  notes: null,
  primaryClientId: null,
};
describe("EvidenceIssueService", () => {
  it("builds a same-case many-to-many matrix and rejects invalid links", async () => {
    const root = await mkdtemp(join(tmpdir(), "plw-evidence-"));
    dirs.push(root);
    const db = new DatabaseConnection(join(root, "data", "workbench.db"));
    await db.initialize();
    const cases = new CaseService(db),
      service = new EvidenceIssueService(db);
    const a = await cases.create(caseInput),
      b = await cases.create({ ...caseInput, caseName: "另一案件" });
    const base = {
      caseId: a.id,
      evidenceType: "书证",
      source: "银行",
      description: null,
      obtainedDate: null,
      status: "已整理" as const,
      authenticityStatus: "已确认" as const,
      relevanceStatus: "相关" as const,
      admissibilityStatus: "基本可采" as const,
      notes: null,
    };
    const e1 = await service.createEvidence({ ...base, title: "转账凭证" });
    const e2 = await service.createEvidence({ ...base, title: "银行流水" });
    const issue = await service.createIssue({
      caseId: a.id,
      title: "是否付款",
      description: null,
      status: "待分析",
      priority: "高",
      notes: null,
    });
    await service.link({
      issueId: issue.id,
      evidenceId: e1.id,
      relationType: "支持",
      strength: "强",
      proofDescription: "显示付款",
      notes: null,
    });
    await service.link({
      issueId: issue.id,
      evidenceId: e2.id,
      relationType: "支持",
      strength: "中",
      proofDescription: null,
      notes: null,
    });
    expect((await service.matrix(a.id)).length).toBe(2);
    await expect(
      service.link({
        issueId: issue.id,
        evidenceId: e1.id,
        relationType: "支持",
        strength: "强",
        proofDescription: null,
        notes: null,
      }),
    ).rejects.toThrow();
    const other = await service.createIssue({
      caseId: b.id,
      title: "另一焦点",
      description: null,
      status: "待分析",
      priority: "普通",
      notes: null,
    });
    await expect(
      service.link({
        issueId: other.id,
        evidenceId: e1.id,
        relationType: "支持",
        strength: "中",
        proofDescription: null,
        notes: null,
      }),
    ).rejects.toThrow("同一案件");
    await db.close();
  });
});
describe("EvidenceIssueService persistence", () => {
  it("persists evidence issues matrix search and dashboard across reopen", async () => {
    const root = await mkdtemp(join(tmpdir(), "plw-evidence-"));
    dirs.push(root);
    const path = join(root, "data", "workbench.db");
    const db = new DatabaseConnection(path);
    await db.initialize();
    const cases = new CaseService(db),
      service = new EvidenceIssueService(db);
    const a = await cases.create(caseInput),
      b = await cases.create({ ...caseInput, caseName: "第二案件" });
    const e = await service.createEvidence({
      caseId: a.id,
      title: "银行流水",
      evidenceType: "书证",
      source: "银行",
      description: null,
      obtainedDate: null,
      status: "待整理",
      authenticityStatus: "未审查",
      relevanceStatus: "未评价",
      admissibilityStatus: "未评价",
      notes: null,
    });
    const i = await service.createIssue({
      caseId: b.id,
      title: "是否履行",
      description: null,
      status: "待分析",
      priority: "普通",
      notes: null,
    });
    expect(e.caseId).toBe(a.id);
    expect(i.caseId).toBe(b.id);
    await db.close();
    const reopened = new DatabaseConnection(path);
    await reopened.initialize();
    const read = new EvidenceIssueService(reopened);
    const search = await read.searchGlobal("银", 20);
    expect(search.evidence).toHaveLength(1);
    expect((search.evidence[0] as { case_id: string }).case_id).toBe(a.id);
    expect((await read.getDashboard()).pendingEvidenceCount).toBe(1);
    expect((await read.getDashboard()).unresolvedIssueCount).toBe(1);
    await reopened.close();
  });
});
