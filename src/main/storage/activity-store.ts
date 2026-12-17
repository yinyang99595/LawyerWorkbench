import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

export const visitSchema = z.object({ type: z.enum(['案件', '客户']), id: z.string().uuid() }).strict();
const entry = z.object({ caseId: z.string().uuid(), at: z.string().datetime() }).strict()
  .or(z.object({ clientId: z.string().uuid(), at: z.string().datetime() }).strict());
const schema = z.object({ skipped: z.string().optional(), checkOnStart: z.boolean().optional(), checkedAt: z.number().int().nonnegative().optional(), greetingSeen: z.boolean().optional(), noticeRead: z.string().optional(), visits: z.array(entry).max(6), backupAt: z.string().datetime().optional() }).strict();
type State = z.infer<typeof schema>;

export class ActivityStore {
  private readonly path: string;
  private queue = Promise.resolve();
  constructor(root: string, private readonly gate: WorkspaceMaintenanceGate) {
    this.path = join(root, 'activity.json');
  }

  private async read(): Promise<State> {
    try {
      return schema.parse(JSON.parse(await readFile(this.path, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError || error instanceof z.ZodError) {
        return { visits: [] };
      }
      throw new Error('访问记录读取失败，请检查工作区权限。');
    }
  }

  async get() {
    await this.queue;
    const state = await this.read();
    return { skipped: state.skipped, checkOnStart: state.checkOnStart, checkedAt: state.checkedAt, greetingSeen: state.greetingSeen, noticeRead: state.noticeRead, backupAt: state.backupAt, visits: state.visits.map(row => 'caseId' in row
      ? { type: '案件' as const, id: row.caseId } : { type: '客户' as const, id: row.clientId }) };
  }

  visit(input: z.infer<typeof visitSchema>) {
    const visit = visitSchema.parse(input);
    return this.update(state => {
      const at = new Date().toISOString();
      const next = visit.type === '案件' ? { caseId: visit.id, at } : { clientId: visit.id, at };
      state.visits = [next, ...state.visits.filter(row => 'caseId' in row
        ? visit.type !== '案件' || row.caseId !== visit.id : visit.type !== '客户' || row.clientId !== visit.id)].slice(0, 6);
    });
  }

  markRead(kind: 'greeting' | 'notice', version: string) {
    return this.gate.withShared(() => this.update(state => {
      if (kind === 'greeting') state.greetingSeen = true;
      else state.noticeRead = version;
    }));
  }

  setChecks(enabled: boolean) {
    return this.gate.withShared(() => this.update(state => {
      state.checkOnStart = enabled;
      if (!enabled) delete state.checkedAt;
    }));
  }

  skipVersion(version: string) {
    return this.gate.withShared(() => this.update(state => { state.skipped = version; }));
  }

  checked() {
    return this.gate.withShared(() => this.update(state => { state.checkedAt = Date.now(); }));
  }

  backup(at: string) {
    return this.update(state => { state.backupAt = at; });
  }

  private update(change: (state: State) => void) {
    const operation = this.queue.then(async () => {
      const state = await this.read();
      change(state);
      const temp = this.path + '.' + randomUUID();
      try {
        await writeFile(temp, JSON.stringify(schema.parse(state)), { flag: 'wx', mode: 0o600 });
        await rename(temp, this.path);
      } finally { await rm(temp, { force: true }).catch(() => undefined); }
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  recordVisit(input: z.infer<typeof visitSchema>) {
    return this.gate.withShared(() => this.visit(input));
  }
}
