import { randomUUID } from "node:crypto";
import {
  DatabaseService,
  type SqlParameter,
} from "../database/database-connection";
import {
  evidenceIdSchema,
  evidenceInputSchema,
  evidenceListSchema,
  issueEvidenceSchema,
  issueIdSchema,
  issueInputSchema,
  issueListSchema,
  type EvidenceInput,
  type EvidenceRecord,
  type IssueEvidenceRecord,
  type IssueInput,
  type IssueRecord,
} from "../../shared/evidence";
type Row = Record<string, SqlParameter>;
export class EvidenceIssueService {
  public constructor(private readonly database: DatabaseService) {}
  async createEvidence(raw: EvidenceInput): Promise<EvidenceRecord> {
    const input = evidenceInputSchema.parse(raw),
      id = randomUUID(),
      now = new Date().toISOString();
    await this.database.transaction((tx) => {
      activeCase(tx, input.caseId);
      tx.run(
        "INSERT INTO evidence (id,case_id,title,evidence_type,source,description,obtained_date,status,authenticity_status,relevance_status,admissibility_status,notes,archived_at,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,NULL)",
        [
          id,
          input.caseId,
          input.title,
          input.evidenceType,
          input.source,
          input.description,
          input.obtainedDate,
          input.status,
          input.authenticityStatus,
          input.relevanceStatus,
          input.admissibilityStatus,
          input.notes,
          now,
          now,
        ],
      );
    });
    return this.getEvidence(id) as Promise<EvidenceRecord>;
  }
  async getEvidence(
    raw: string | { id: string },
  ): Promise<EvidenceRecord | null> {
    const id = evidenceIdSchema.parse(
      typeof raw === "string" ? { id: raw } : raw,
    ).id;
    return this.database.read((tx) => {
      const r = tx.select<Row>("SELECT * FROM evidence WHERE id=?", [id])[0];
      return r ? evidence(r) : null;
    });
  }
  async listEvidence(raw: unknown) {
    const q = evidenceListSchema.parse(raw);
    return this.database.read((tx) => {
      const p: SqlParameter[] = [q.caseId];
      let w = "WHERE case_id=? AND deleted_at IS NULL";
      if (q.targetId) { w += " AND id=?"; p.push(q.targetId); }
      if (q.query) {
        w += " AND (title LIKE ? OR source LIKE ?)";
        p.push(`%${q.query}%`, `%${q.query}%`);
      }
      if (q.evidenceType) {
        w += " AND evidence_type=?";
        p.push(q.evidenceType);
      }
      if (q.status) {
        w += " AND status=?";
        p.push(q.status);
      }
      const total = Number(
        tx.select<{ total: number }>(
          `SELECT COUNT(*) total FROM evidence ${w}`,
          p,
        )[0]?.total ?? 0,
      );
      const items = tx
        .select<Row>(
          `SELECT * FROM evidence ${w} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
          [...p, q.limit, q.offset],
        )
        .map(evidence);
      return { items, total };
    });
  }
  async removeEvidence(raw: { id: string }) {
    const id = evidenceIdSchema.parse(raw).id,
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run("UPDATE evidence SET deleted_at=?,updated_at=? WHERE id=?", [
        now,
        now,
        id,
      ]),
    );
  }
  async restoreEvidence(raw: { id: string }) {
    const id = evidenceIdSchema.parse(raw).id,
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run("UPDATE evidence SET deleted_at=NULL,updated_at=? WHERE id=?", [
        now,
        id,
      ]),
    );
    return this.getEvidence(id);
  }
  async archiveEvidence(raw: { id: string }) {
    const id = evidenceIdSchema.parse(raw).id,
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run(
        "UPDATE evidence SET status='已归档',archived_at=?,updated_at=? WHERE id=? AND deleted_at IS NULL",
        [now, now, id],
      ),
    );
    return this.getEvidence(id);
  }
  async updateEvidence(raw: unknown) {
    const x = evidenceInputSchema
        .extend({ id: evidenceIdSchema.shape.id })
        .parse(raw),
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run(
        "UPDATE evidence SET title=?,evidence_type=?,source=?,description=?,obtained_date=?,status=?,authenticity_status=?,relevance_status=?,admissibility_status=?,notes=?,updated_at=? WHERE id=? AND deleted_at IS NULL",
        [
          x.title,
          x.evidenceType,
          x.source,
          x.description,
          x.obtainedDate,
          x.status,
          x.authenticityStatus,
          x.relevanceStatus,
          x.admissibilityStatus,
          x.notes,
          now,
          x.id,
        ],
      ),
    );
    return this.getEvidence(x.id);
  }
  async unarchiveEvidence(raw: { id: string }) {
    const id = evidenceIdSchema.parse(raw).id,
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run(
        "UPDATE evidence SET status='已整理',archived_at=NULL,updated_at=? WHERE id=? AND deleted_at IS NULL",
        [now, id],
      ),
    );
    return this.getEvidence(id);
  }
  async createIssue(raw: IssueInput): Promise<IssueRecord> {
    const i = issueInputSchema.parse(raw),
      id = randomUUID(),
      now = new Date().toISOString();
    await this.database.transaction((tx) => {
      activeCase(tx, i.caseId);
      tx.run(
        "INSERT INTO issues (id,case_id,title,description,status,priority,notes,archived_at,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,NULL,?,?,NULL)",
        [
          id,
          i.caseId,
          i.title,
          i.description,
          i.status,
          i.priority,
          i.notes,
          now,
          now,
        ],
      );
    });
    return this.getIssue(id) as Promise<IssueRecord>;
  }
  async getIssue(raw: string | { id: string }): Promise<IssueRecord | null> {
    const id = issueIdSchema.parse(
      typeof raw === "string" ? { id: raw } : raw,
    ).id;
    return this.database.read((tx) => {
      const r = tx.select<Row>(
        "SELECT i.*, (SELECT COUNT(*) FROM issue_evidence ie INNER JOIN evidence e ON e.id=ie.evidence_id WHERE ie.issue_id=i.id AND e.deleted_at IS NULL) evidence_count FROM issues i WHERE id=?",
        [id],
      )[0];
      return r ? issue(r) : null;
    });
  }
  async listIssues(raw: unknown) {
    const q = issueListSchema.parse(raw);
    return this.database.read((tx) => {
      const p: SqlParameter[] = [q.caseId];
      let w = "WHERE i.case_id=? AND i.deleted_at IS NULL";
      if (q.targetId) { w += " AND i.id=?"; p.push(q.targetId); }
      if (q.query) {
        w += " AND (i.title LIKE ? OR i.description LIKE ?)";
        p.push(`%${q.query}%`, `%${q.query}%`);
      }
      if (q.status) {
        w += " AND i.status=?";
        p.push(q.status);
      }
      const field = {
        updatedAt: "i.updated_at",
        createdAt: "i.created_at",
        title: "i.title",
        priority: "i.priority",
        status: "i.status",
      }[q.sortBy];
      const direction = q.sortDirection.toUpperCase();
      const total = Number(
        tx.select<{ total: number }>(
          `SELECT COUNT(*) total FROM issues i ${w}`,
          p,
        )[0]?.total ?? 0,
      );
      const items = tx
        .select<Row>(
          `SELECT i.*, (SELECT COUNT(*) FROM issue_evidence ie INNER JOIN evidence e ON e.id=ie.evidence_id WHERE ie.issue_id=i.id AND e.deleted_at IS NULL) evidence_count FROM issues i ${w} ORDER BY ${field} ${direction}, i.id DESC LIMIT ? OFFSET ?`,
          [...p, q.limit, q.offset],
        )
        .map(issue);
      return { items, total };
    });
  }
  async removeIssue(raw: { id: string }) {
    const id = issueIdSchema.parse(raw).id,
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run("UPDATE issues SET deleted_at=?,updated_at=? WHERE id=?", [
        now,
        now,
        id,
      ]),
    );
  }
  async restoreIssue(raw: { id: string }) {
    const id = issueIdSchema.parse(raw).id,
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run("UPDATE issues SET deleted_at=NULL,updated_at=? WHERE id=?", [
        now,
        id,
      ]),
    );
    return this.getIssue(id);
  }
  async updateIssue(raw: unknown) {
    const x = issueInputSchema
        .extend({ id: issueIdSchema.shape.id })
        .parse(raw),
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run(
        "UPDATE issues SET title=?,description=?,status=?,priority=?,notes=?,updated_at=? WHERE id=? AND deleted_at IS NULL",
        [x.title, x.description, x.status, x.priority, x.notes, now, x.id],
      ),
    );
    return this.getIssue(x.id);
  }
  async archiveIssue(raw: { id: string }) {
    const id = issueIdSchema.parse(raw).id,
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run(
        "UPDATE issues SET status='已归档',archived_at=?,updated_at=? WHERE id=? AND deleted_at IS NULL",
        [now, now, id],
      ),
    );
    return this.getIssue(id);
  }
  async unarchiveIssue(raw: { id: string }) {
    const id = issueIdSchema.parse(raw).id,
      now = new Date().toISOString();
    await this.database.transaction((tx) =>
      tx.run(
        "UPDATE issues SET status='已明确',archived_at=NULL,updated_at=? WHERE id=? AND deleted_at IS NULL",
        [now, id],
      ),
    );
    return this.getIssue(id);
  }
  async link(raw: unknown): Promise<void> {
    const x = issueEvidenceSchema.parse(raw),
      now = new Date().toISOString();
    await this.database.transaction((tx) => {
      const issue = tx.select<{ case_id: string }>(
        "SELECT case_id FROM issues WHERE id=? AND deleted_at IS NULL",
        [x.issueId],
      )[0];
      const ev = tx.select<{ case_id: string }>(
        "SELECT case_id FROM evidence WHERE id=? AND deleted_at IS NULL",
        [x.evidenceId],
      )[0];
      if (!issue || !ev || issue.case_id !== ev.case_id)
        throw new Error("证据与争议焦点必须属于同一案件。");
      tx.run(
        "INSERT INTO issue_evidence (issue_id,evidence_id,relation_type,strength,proof_description,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
        [
          x.issueId,
          x.evidenceId,
          x.relationType,
          x.strength,
          x.proofDescription,
          x.notes,
          now,
          now,
        ],
      );
    });
  }
  async matrix(caseId: string): Promise<IssueEvidenceRecord[]> {
    return this.database.read((tx) =>
      tx
        .select<Row>(
          "SELECT ie.issue_id,ie.evidence_id,i.title issue_title,e.title evidence_title,ie.relation_type,ie.strength,ie.proof_description,ie.notes FROM issue_evidence ie INNER JOIN issues i ON i.id=ie.issue_id INNER JOIN evidence e ON e.id=ie.evidence_id WHERE i.case_id=? AND i.deleted_at IS NULL AND e.deleted_at IS NULL",
          [caseId],
        )
        .map((r) => ({
          issueId: r.issue_id as string,
          evidenceId: r.evidence_id as string,
          issueTitle: r.issue_title as string,
          evidenceTitle: r.evidence_title as string,
          relationType: r.relation_type as IssueEvidenceRecord["relationType"],
          strength: r.strength as IssueEvidenceRecord["strength"],
          proofDescription: r.proof_description as string | null,
          notes: r.notes as string | null,
        })),
    );
  }
  async removeLink(issueId: string, evidenceId: string) {
    await this.database.transaction((tx) =>
      tx.run("DELETE FROM issue_evidence WHERE issue_id=? AND evidence_id=?", [
        issueId,
        evidenceId,
      ]),
    );
  }

  async searchGlobal(query: string, limit: number) {
    const pattern = `%${query.replace(/([%_\\])/g, "\\$1")}%`;
    return this.database.read((tx) => ({
      evidence: tx.select<Row>(
        "SELECT e.id, e.case_id, c.case_name, e.title, e.evidence_type, e.status, e.updated_at FROM evidence e INNER JOIN cases c ON c.id=e.case_id WHERE e.deleted_at IS NULL AND c.deleted_at IS NULL AND (e.title LIKE ? ESCAPE '\\' OR e.source LIKE ? ESCAPE '\\') ORDER BY e.updated_at DESC LIMIT ?",
        [pattern, pattern, limit],
      ),
      issues: tx.select<Row>(
        "SELECT i.id, i.case_id, c.case_name, i.title, i.status, i.priority, i.updated_at FROM issues i INNER JOIN cases c ON c.id=i.case_id WHERE i.deleted_at IS NULL AND c.deleted_at IS NULL AND (i.title LIKE ? ESCAPE '\\' OR i.description LIKE ? ESCAPE '\\') ORDER BY i.updated_at DESC LIMIT ?",
        [pattern, pattern, limit],
      ),
    }));
  }

  async getDashboard() {
    return this.database.read((tx) => ({
      evidenceCount: Number(tx.select<{ total: number }>("SELECT COUNT(*) total FROM evidence e INNER JOIN cases c ON c.id=e.case_id WHERE e.deleted_at IS NULL AND e.archived_at IS NULL AND c.deleted_at IS NULL")[0]?.total ?? 0),
      pendingEvidenceCount: Number(tx.select<{ total: number }>("SELECT COUNT(*) total FROM evidence e INNER JOIN cases c ON c.id=e.case_id WHERE e.deleted_at IS NULL AND e.archived_at IS NULL AND e.status='待整理' AND c.deleted_at IS NULL")[0]?.total ?? 0),
      issueCount: Number(tx.select<{ total: number }>("SELECT COUNT(*) total FROM issues i INNER JOIN cases c ON c.id=i.case_id WHERE i.deleted_at IS NULL AND i.archived_at IS NULL AND c.deleted_at IS NULL")[0]?.total ?? 0),
      unresolvedIssueCount: Number(tx.select<{ total: number }>("SELECT COUNT(*) total FROM issues i INNER JOIN cases c ON c.id=i.case_id WHERE i.deleted_at IS NULL AND i.archived_at IS NULL AND i.status NOT IN ('已解决','已归档') AND c.deleted_at IS NULL")[0]?.total ?? 0),
      recentEvidence: tx.select<Row>("SELECT e.id,e.case_id,c.case_name,e.title,e.created_at FROM evidence e INNER JOIN cases c ON c.id=e.case_id WHERE e.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY e.created_at DESC LIMIT 5"),
      recentIssues: tx.select<Row>("SELECT i.id,i.case_id,c.case_name,i.title,i.created_at FROM issues i INNER JOIN cases c ON c.id=i.case_id WHERE i.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY i.created_at DESC LIMIT 5"),
    }));
  }
  async updateLink(raw: unknown) {
    const x = issueEvidenceSchema.parse(raw);
    await this.database.transaction((tx) => {
      const issue = tx.select<{ case_id: string }>(
        "SELECT case_id FROM issues WHERE id=? AND deleted_at IS NULL",
        [x.issueId],
      )[0];
      const ev = tx.select<{ case_id: string }>(
        "SELECT case_id FROM evidence WHERE id=? AND deleted_at IS NULL",
        [x.evidenceId],
      )[0];
      if (!issue || !ev || issue.case_id !== ev.case_id)
        throw new Error("证据与争议焦点必须属于同一案件。");
      tx.run(
        "UPDATE issue_evidence SET relation_type=?,strength=?,proof_description=?,notes=?,updated_at=? WHERE issue_id=? AND evidence_id=?",
        [
          x.relationType,
          x.strength,
          x.proofDescription,
          x.notes,
          new Date().toISOString(),
          x.issueId,
          x.evidenceId,
        ],
      );
    });
  }
}
function activeCase(
  tx: {
    select<T extends Record<string, SqlParameter>>(
      s: string,
      p?: SqlParameter[],
    ): T[];
  },
  id: string,
) {
  if (
    !tx.select<{ id: string }>(
      "SELECT id FROM cases WHERE id=? AND deleted_at IS NULL",
      [id],
    )[0]
  )
    throw new Error("案件不存在或已删除。");
}
function evidence(r: Row): EvidenceRecord {
  return {
    id: r.id as string,
    caseId: r.case_id as string,
    title: r.title as string,
    evidenceType: r.evidence_type as string,
    source: r.source as string | null,
    description: r.description as string | null,
    obtainedDate: r.obtained_date as string | null,
    status: r.status as EvidenceRecord["status"],
    authenticityStatus:
      r.authenticity_status as EvidenceRecord["authenticityStatus"],
    relevanceStatus: r.relevance_status as EvidenceRecord["relevanceStatus"],
    admissibilityStatus:
      r.admissibility_status as EvidenceRecord["admissibilityStatus"],
    notes: r.notes as string | null,
    archivedAt: r.archived_at as string | null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    deletedAt: r.deleted_at as string | null,
  };
}
function issue(r: Row): IssueRecord {
  return {
    id: r.id as string,
    caseId: r.case_id as string,
    title: r.title as string,
    description: r.description as string | null,
    status: r.status as IssueRecord["status"],
    priority: r.priority as IssueRecord["priority"],
    notes: r.notes as string | null,
    archivedAt: r.archived_at as string | null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    deletedAt: r.deleted_at as string | null,
    evidenceCount: Number(r.evidence_count ?? 0),
  };
}
