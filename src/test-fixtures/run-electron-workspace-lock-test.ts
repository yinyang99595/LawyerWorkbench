import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = await mkdtemp(join(tmpdir(), 'plw-electron-lock-'));
const electron = process.env.PLW_ELECTRON_EXECUTABLE ?? join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe');
const fixture = join(process.cwd(), 'src', 'test-fixtures', 'electron-workspace-lock-fixture.cjs');
const workspaceId = randomUUID();
let holder: ChildProcess | undefined;

try {
  holder = launch('hold');
  await waitForFile(join(root, 'hold.result'), holder);
  assertEqual(await readFile(join(root, 'hold.result'), 'utf8'), 'acquired', 'first Electron process');

  const blocked = launch('blocked');
  const blockedCode = await waitForExit(blocked);
  assertEqual(blockedCode, 23, 'second Electron exit code');
  assertEqual(await readFile(join(root, 'blocked.result'), 'utf8'), 'blocked', 'second Electron process');

  holder.kill('SIGKILL');
  await waitForExit(holder);
  holder = undefined;

  const reacquired = launch('reacquired');
  const reacquiredCode = await waitForExit(reacquired);
  assertEqual(reacquiredCode, 0, 'third Electron exit code');
  assertEqual(await readFile(join(root, 'reacquired.result'), 'utf8'), 'acquired', 'third Electron process');

  process.stdout.write(JSON.stringify({ first: 'acquired', second: 'blocked', afterCrash: 'reacquired' }));
} finally {
  holder?.kill('SIGKILL');
  await rm(root, { recursive: true, force: true });
}

function launch(mode: string): ChildProcess {
  const child = spawn(electron, [fixture], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PLW_ELECTRON_LOCK_ROOT: root,
      PLW_ELECTRON_LOCK_WORKSPACE_ID: workspaceId,
      PLW_ELECTRON_LOCK_MODE: mode
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  const errors: Buffer[] = [];
  child.stderr?.on('data', (chunk: Buffer) => errors.push(chunk));
  child.once('exit', () => {
    if (child.exitCode !== 0 && errors.length > 0) {
      process.stderr.write(Buffer.concat(errors));
    }
  });
  return child;
}

function waitForExit(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null) {
    return Promise.resolve(child.exitCode);
  }
  return new Promise((resolveExit) => child.once('exit', (code) => resolveExit(code)));
}

async function waitForFile(path: string, child: ChildProcess): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      await access(path);
      return;
    } catch {
      if (child.exitCode !== null) {
        throw new Error(`Electron exited with code ${child.exitCode} before creating ${path}`);
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 25));
    }
  }
  throw new Error(`timed out waiting for ${path}`);
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, received ${String(actual)}`);
  }
}
