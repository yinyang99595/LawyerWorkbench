import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppConfigurationStore } from './app-configuration';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('AppConfigurationStore', () => {
  it('creates and reads a validated default configuration', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-config-'));
    temporaryDirectories.push(directory);
    const configurationPath = join(directory, 'config', 'settings.json');
    const store = new AppConfigurationStore(configurationPath);

    expect(await store.load()).toMatchObject({ version: 1, language: 'zh-CN', theme: 'system' });
    expect(JSON.parse(await readFile(configurationPath, 'utf8'))).toMatchObject({ backupDirectory: null });
    expect(await store.load()).toMatchObject({ version: 1 });
  });
});
