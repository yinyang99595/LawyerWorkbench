import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APPLICATION_ID, assertRuntimePackageName, PACKAGE_NAME, PRODUCT_NAME } from './application-identity';

describe('application identity', () => {
  it('matches the immutable package and installer identity', async () => {
    const packageJson = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')) as {
      name: string;
      build: { appId: string; productName: string };
    };

    expect(packageJson.name).toBe(PACKAGE_NAME);
    expect(packageJson.build.appId).toBe(APPLICATION_ID);
    expect(packageJson.build.productName).toBe(PRODUCT_NAME);
  });

  it('accepts only the fixed package name as the production runtime name', () => {
    expect(() => assertRuntimePackageName('production', PACKAGE_NAME)).not.toThrow();
    expect(() => assertRuntimePackageName('production', PRODUCT_NAME)).toThrow('运行时 packageName');
    expect(() => assertRuntimePackageName('production', 'unknown-workbench')).toThrow('运行时 packageName');
  });

  it('does not block development or test runtime names', () => {
    expect(() => assertRuntimePackageName('development', PRODUCT_NAME)).not.toThrow();
    expect(() => assertRuntimePackageName('test', 'unknown-workbench')).not.toThrow();
  });
});
