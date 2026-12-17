import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer, type Server } from 'node:net';
import { APPLICATION_ID, type WorkspaceEnvironment } from '../../shared/application-identity';

export interface WorkspaceLockOwner {
  workspaceId: string;
  processId: number;
  environment: WorkspaceEnvironment;
  acquiredAt: string;
  nonce: string;
}

export class WorkspaceInUseError extends Error {
  public constructor(public readonly diagnosticOwner: WorkspaceLockOwner | null) {
    super(diagnosticOwner
      ? `工作区正由进程 ${diagnosticOwner.processId} 使用。`
      : '工作区正由另一个应用进程使用。');
  }
}

export class WorkspaceProcessLock {
  private released = false;

  private constructor(
    private readonly server: Server,
    private readonly recordPath: string,
    public readonly owner: WorkspaceLockOwner
  ) {}

  public static async acquire(input: {
    dataRoot: string;
    workspaceId: string;
    environment: WorkspaceEnvironment;
  }): Promise<WorkspaceProcessLock> {
    const recordPath = join(input.dataRoot, '.maintenance', 'workspace.lock.json');
    const endpoint = getWorkspaceLockEndpoint(input.workspaceId);
    const server = createServer((socket) => socket.destroy());
    try {
      await listen(server, endpoint);
    } catch (error) {
      server.close();
      if (isAddressInUse(error)) {
        throw new WorkspaceInUseError(await readDiagnosticOwner(recordPath));
      }
      throw error;
    }

    const owner: WorkspaceLockOwner = {
      workspaceId: input.workspaceId,
      processId: process.pid,
      environment: input.environment,
      acquiredAt: new Date().toISOString(),
      nonce: randomUUID()
    };
    try {
      await mkdir(join(input.dataRoot, '.maintenance'), { recursive: true });
      await writeFile(recordPath, JSON.stringify(owner, null, 2), { encoding: 'utf8', mode: 0o600 });
      return new WorkspaceProcessLock(server, recordPath, owner);
    } catch (error) {
      await closeServer(server);
      throw error;
    }
  }

  public async release(): Promise<void> {
    if (this.released) {
      return;
    }
    this.released = true;
    await closeServer(this.server);
    const current = await readDiagnosticOwner(this.recordPath);
    if (current?.nonce === this.owner.nonce) {
      await rm(this.recordPath, { force: true });
    }
  }
}

export function getWorkspaceLockEndpoint(workspaceId: string): string {
  const digest = createHash('sha256').update(`${APPLICATION_ID}:${workspaceId}`).digest('hex').slice(0, 32);
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\personal-lawyer-workbench-${digest}`
    : join(tmpdir(), `personal-lawyer-workbench-${digest}.sock`);
}

function listen(server: Server, endpoint: string): Promise<void> {
  return new Promise((resolveListen, rejectListen) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      rejectListen(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(endpoint);
  });
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }
  return new Promise((resolveClose, rejectClose) => {
    server.close((error) => error ? rejectClose(error) : resolveClose());
  });
}

async function readDiagnosticOwner(path: string): Promise<WorkspaceLockOwner | null> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (
      typeof value === 'object' && value !== null &&
      'workspaceId' in value && typeof value.workspaceId === 'string' &&
      'processId' in value && typeof value.processId === 'number' &&
      'environment' in value && (value.environment === 'production' || value.environment === 'development' || value.environment === 'test') &&
      'acquiredAt' in value && typeof value.acquiredAt === 'string' &&
      'nonce' in value && typeof value.nonce === 'string'
    ) {
      return value as WorkspaceLockOwner;
    }
    return null;
  } catch {
    return null;
  }
}

function isAddressInUse(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EADDRINUSE';
}
