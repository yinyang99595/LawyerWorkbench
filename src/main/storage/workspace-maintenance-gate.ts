import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

export type WorkspaceTokenMode = 'shared' | 'exclusive';

export class WorkspaceGateDrainingError extends Error {}
export class WorkspaceLockUpgradeError extends Error {}
export class WorkspaceTokenError extends Error {}

export class WorkspaceOperationToken {
  private active = true;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly pendingFailures: unknown[] = [];

  public readonly id = randomUUID();

  public constructor(
    private readonly gateId: string,
    public readonly mode: WorkspaceTokenMode
  ) {}

  public assertBelongsTo(gateId: string): void {
    if (!this.active || this.gateId !== gateId) {
      throw new WorkspaceTokenError('工作区操作许可无效或已经释放。');
    }
  }

  public track<T>(operation: Promise<T>): Promise<T> {
    this.assertBelongsTo(this.gateId);
    this.pending.add(operation);
    void operation.catch((error) => this.pendingFailures.push(error));
    void operation.finally(() => this.pending.delete(operation)).catch(() => undefined);
    return operation;
  }

  public async waitForPending(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending]);
    }
    if (this.pendingFailures.length > 0) {
      throw this.pendingFailures[0];
    }
  }

  public deactivate(): void {
    this.active = false;
  }
}

interface Waiter {
  mode: WorkspaceTokenMode;
  resolve: () => void;
  reject: (error: Error) => void;
}

export class WorkspaceMaintenanceGate {
  private readonly id = randomUUID();
  private readonly context = new AsyncLocalStorage<WorkspaceOperationToken>();
  private activeShared = 0;
  private activeExclusive = false;
  private draining = false;
  private readonly waiters: Waiter[] = [];
  private readonly idleWaiters = new Set<() => void>();

  public withShared<T>(operation: (token: WorkspaceOperationToken) => Promise<T> | T): Promise<T> {
    const current = this.context.getStore();
    if (current) {
      current.assertBelongsTo(this.id);
      return current.track(Promise.resolve().then(() => operation(current)));
    }
    return this.runWithNewToken('shared', operation);
  }

  public withExclusive<T>(operation: (token: WorkspaceOperationToken) => Promise<T> | T): Promise<T> {
    const current = this.context.getStore();
    if (current) {
      current.assertBelongsTo(this.id);
      if (current.mode === 'shared') {
        return Promise.reject(new WorkspaceLockUpgradeError('普通操作不能升级为维护独占锁。'));
      }
      return Promise.reject(new WorkspaceLockUpgradeError('维护操作不能嵌套申请第二个独占锁。'));
    }
    return this.runWithNewToken('exclusive', operation);
  }

  public currentToken(): WorkspaceOperationToken | null {
    const token = this.context.getStore();
    if (!token) {
      return null;
    }
    token.assertBelongsTo(this.id);
    return token;
  }

  public beginDraining(): void {
    if (this.draining) {
      return;
    }
    this.draining = true;
    const error = new WorkspaceGateDrainingError('工作区正在关闭，不再接受新的操作。');
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(error);
    }
    this.notifyIdleIfNeeded();
  }

  public waitForIdle(): Promise<void> {
    if (this.isIdle()) {
      return Promise.resolve();
    }
    return new Promise((resolveIdle) => this.idleWaiters.add(resolveIdle));
  }

  public isDraining(): boolean {
    return this.draining;
  }

  private async runWithNewToken<T>(
    mode: WorkspaceTokenMode,
    operation: (token: WorkspaceOperationToken) => Promise<T> | T
  ): Promise<T> {
    await this.acquire(mode);
    const token = new WorkspaceOperationToken(this.id, mode);
    let result: T | undefined;
    let failure: unknown;
    try {
      try {
        result = await this.context.run(token, () => operation(token));
      } catch (error) {
        failure = error;
      }
      await token.waitForPending();
      if (failure !== undefined) {
        throw failure;
      }
      return result as T;
    } finally {
      token.deactivate();
      this.release(mode);
    }
  }

  private acquire(mode: WorkspaceTokenMode): Promise<void> {
    if (this.draining) {
      return Promise.reject(new WorkspaceGateDrainingError('工作区正在关闭，不再接受新的操作。'));
    }
    if (this.canAcquireImmediately(mode)) {
      this.markAcquired(mode);
      return Promise.resolve();
    }
    return new Promise((resolveAcquire, rejectAcquire) => {
      this.waiters.push({ mode, resolve: resolveAcquire, reject: rejectAcquire });
    });
  }

  private canAcquireImmediately(mode: WorkspaceTokenMode): boolean {
    if (mode === 'exclusive') {
      return !this.activeExclusive && this.activeShared === 0 && this.waiters.length === 0;
    }
    return !this.activeExclusive && !this.waiters.some((waiter) => waiter.mode === 'exclusive');
  }

  private markAcquired(mode: WorkspaceTokenMode): void {
    if (mode === 'exclusive') {
      this.activeExclusive = true;
    } else {
      this.activeShared += 1;
    }
  }

  private release(mode: WorkspaceTokenMode): void {
    if (mode === 'exclusive') {
      this.activeExclusive = false;
    } else {
      this.activeShared -= 1;
    }
    this.dispatch();
    this.notifyIdleIfNeeded();
  }

  private dispatch(): void {
    if (this.draining || this.activeExclusive || this.activeShared > 0 || this.waiters.length === 0) {
      return;
    }
    const first = this.waiters[0];
    if (first?.mode === 'exclusive') {
      this.waiters.shift();
      this.markAcquired('exclusive');
      first.resolve();
      return;
    }
    while (this.waiters[0]?.mode === 'shared') {
      const waiter = this.waiters.shift();
      if (!waiter) {
        break;
      }
      this.markAcquired('shared');
      waiter.resolve();
    }
  }

  private isIdle(): boolean {
    return this.activeShared === 0 && !this.activeExclusive && this.waiters.length === 0;
  }

  private notifyIdleIfNeeded(): void {
    if (!this.isIdle()) {
      return;
    }
    for (const resolveIdle of this.idleWaiters) {
      resolveIdle();
    }
    this.idleWaiters.clear();
  }
}
