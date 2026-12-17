import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { recoverPendingRestore, startRestore } from './restore-swap';

it.each(['partial', 'complete'])('recovers a %s swap left pending at startup', async phase => {
  const root = await mkdtemp(join(tmpdir(), 'plw-interrupted-'));
  const stage = join(root, 'stage');
  const pending = join(root, '.restore-pending');
  const paths = ['data/workbench.db', 'files/objects/a', 'files/.trash/b', 'config/settings.json'];
  try {
    for (const base of [root, stage]) {
      for (const path of paths) {
        await mkdir(join(base, path, '..'), { recursive: true });
        await writeFile(join(base, path), base === root ? 'before' : 'after');
      }
    }
    await startRestore(root, stage);
    if (phase === 'partial') {
      // Simulate interruption between the two renames for one directory.
      await rename(join(root, 'config'), join(pending, 'config'));
    }
    await recoverPendingRestore(root);
    await recoverPendingRestore(root);
    for (const path of paths) expect(await readFile(join(root, path), 'utf8')).toBe('before');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
