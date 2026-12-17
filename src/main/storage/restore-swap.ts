import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

const directories = ['files/objects', 'files/.trash', 'config'];
const database = 'workbench.db';

async function present(path: string, directory = true): Promise<boolean> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())) {
      throw new Error('恢复目录或文件类型异常。');
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

// The pending name is the rollback marker. Rename it away before any cleanup.
export async function finishRestore(root: string): Promise<void> {
  const retired = join(root, '.restore-retired-' + randomUUID());
  await rename(join(root, '.restore-pending'), retired);
  await rm(retired, { recursive: true, force: true }).catch(() => undefined);
}

export async function startRestore(root: string, stage: string): Promise<void> {
  const pending = join(root, '.restore-pending');
  const original = join(stage, 'original');
  await mkdir(original);
  await mkdir(join(original, 'files'));
  if (!await present(join(root, 'files'))) throw new Error('附件目录不存在。');
  for (const name of directories) {
    const live = join(root, name);
    await mkdir(join(stage, name), { recursive: true });
    if (!await present(live)) await mkdir(live);
  }
  if ((await readdir(join(root, 'config'))).some(file => file !== 'settings.json')) {
    throw new Error('配置目录中存在未备份文件，已停止恢复。');
  }
  // Keep the live database path present even if the process exits during replacement.
  const liveDb = join(root, 'data', database);
  await link(liveDb, join(original, database));
  await rename(stage, pending);
  for (const name of directories) {
    await rename(join(root, name), join(pending, 'original', name));
    await rename(join(pending, name), join(root, name));
  }
  await rename(join(pending, 'data', database), liveDb);
}

export async function recoverPendingRestore(root: string): Promise<void> {
  const pending = join(root, '.restore-pending');
  if (!await present(pending)) return;
  const original = join(pending, 'original');
  if (!await present(original) || !await present(join(original, 'files')) ||
      !await present(join(root, 'files')) || !await present(join(pending, 'files')) || !await present(join(pending, 'data'))) {
    throw new Error('恢复记录不完整，已停止打开工作区。');
  }
  const priorDb = join(original, database);
  const liveDb = join(root, 'data', database);
  if (!await present(priorDb, false) || !await present(liveDb, false)) {
    throw new Error('无法确认恢复前数据库。');
  }
  const stagedDb = join(pending, 'data', database);
  if (!await present(stagedDb, false)) {
    const replacement = join(pending, 'rollback.db');
    if (!await present(replacement, false)) await link(priorDb, replacement);
    const before = await lstat(priorDb, { bigint: true });
    const live = await lstat(liveDb, { bigint: true });
    if (before.dev !== live.dev || before.ino !== live.ino) await rename(replacement, liveDb);
  }
  for (const name of directories) {
    const prior = join(original, name);
    const live = join(root, name);
    if (await present(prior)) {
      if (await present(live)) await rename(live, join(pending, name));
      await rename(prior, live);
    } else if (!await present(live) || !await present(join(pending, name))) {
      throw new Error('无法确认恢复前目录。');
    }
  }
  await finishRestore(root);
}
