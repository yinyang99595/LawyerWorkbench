import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ApplicationLogger } from './logger';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('ApplicationLogger', () => {
  it('redacts API keys from log details', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plw-logs-'));
    temporaryDirectories.push(directory);
    const logger = new ApplicationLogger(directory);
    await logger.write('warn', 'provider_configuration_failed', 'apiKey=super-secret-value');

    const contents = await readFile(join(directory, 'application.log'), 'utf8');
    expect(contents).not.toContain('super-secret-value');
    expect(contents).toContain('[REDACTED]');
  });
});
