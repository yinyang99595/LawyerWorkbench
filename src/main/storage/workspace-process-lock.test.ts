import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceInUseError, WorkspaceProcessLock, getWorkspaceLockEndpoint } from './workspace-process-lock';

const roots: string[] = [];
const locks: WorkspaceProcessLock[] = [];

afterEach(async () => {
  await Promise.all(locks.splice(0).map((lock) => lock.release()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('WorkspaceProcessLock', () => {
  it('allows different workspaces but rejects a second writer for the same workspace', async () => {
    const firstRoot = await temporaryRoot();
    const secondRoot = await temporaryRoot();
    const firstId = randomUUID();
    const first = await acquire(firstRoot, firstId);
    const second = await acquire(secondRoot, randomUUID());
    locks.push(first, second);

    await expect(WorkspaceProcessLock.acquire({ dataRoot: firstRoot, workspaceId: firstId, environment: 'test' }))
      .rejects.toBeInstanceOf(WorkspaceInUseError);
  });

  it('can be acquired again after an orderly release', async () => {
    const root = await temporaryRoot();
    const workspaceId = randomUUID();
    const first = await acquire(root, workspaceId);
    await first.release();

    const second = await acquire(root, workspaceId);
    locks.push(second);
  });

  it.runIf(process.platform === 'win32')('is released by Windows after the owning process is forcibly terminated', async () => {
    const root = await temporaryRoot();
    const workspaceId = randomUUID();
    const endpoint = getWorkspaceLockEndpoint(workspaceId);
    const child = spawn(process.execPath, ['-e', [
      "const net=require('node:net')",
      'const server=net.createServer(socket=>socket.destroy())',
      "server.listen(process.argv[1],()=>process.stdout.write('ready'))",
      'setInterval(()=>{},1000)'
    ].join(';'), endpoint], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    await once(child.stdout!, 'data');

    await expect(WorkspaceProcessLock.acquire({ dataRoot: root, workspaceId, environment: 'test' }))
      .rejects.toBeInstanceOf(WorkspaceInUseError);
    child.kill('SIGKILL');
    await once(child, 'exit');

    const lock = await retryAcquire(root, workspaceId);
    locks.push(lock);
  });
});

async function acquire(root: string, workspaceId: string): Promise<WorkspaceProcessLock> {
  return WorkspaceProcessLock.acquire({ dataRoot: root, workspaceId, environment: 'test' });
}

async function retryAcquire(root: string, workspaceId: string): Promise<WorkspaceProcessLock> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      return await acquire(root, workspaceId);
    } catch (error) {
      lastError = error;
      await new Promise((resolveWait) => setTimeout(resolveWait, 25));
    }
  }
  throw lastError;
}

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'plw-process-lock-'));
  roots.push(root);
  return root;
}
