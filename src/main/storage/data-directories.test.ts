import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureApplicationDirectories } from './data-directories';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('ensureApplicationDirectories', () => {
  it('creates isolated application directories', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-directories-'));
    temporaryDirectories.push(root);
    const directories = await ensureApplicationDirectories(join(root, 'workbench'));

    await expect(Promise.all(Object.values(directories).map((directory) => access(directory)))).resolves.toHaveLength(6);
  });
});
