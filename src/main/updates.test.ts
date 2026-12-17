import { expect, it, vi } from 'vitest';
import { latest, UpdateChecker } from './updates';
import { APPLICATION_VERSION } from '../shared/application-identity';

function response(v: string, changes = {}) {
  return vi.fn(async () => Response.json({
    tag_name: 'v' + v, draft: false, prerelease: false,
    assets: [{ name: 'LawyerWorkbench-Setup-' + v + '.exe', state: 'uploaded', size: 90 }], ...changes
  }));
}

it.each([[APPLICATION_VERSION, false], ['0.1.0', false], ['0.10.0', true], ['1.0.0', true]] as const)('compares %s numerically', async (v, available) => {
  const request = response(v);
  expect(await latest(request)).toEqual({ version: v, available });
  expect(request).toHaveBeenCalledWith('https://api.github.com/repos/yinyang99595/LawyerWorkbench/releases/latest',
    expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
});

it.each([{ prerelease: true }, { draft: true }, { assets: [] }, { tag_name: 'v2.0.0-beta' }])('rejects unsuitable releases', async change => {
  await expect(latest(response('2.0.0', change))).rejects.toThrow();
});
it.each([403,404,500])('does not report HTTP %i as up to date', async status => {
  await expect(latest(async () => new Response('', { status }))).rejects.toThrow();
});

it('stays offline by default, respects cooldown and coalesces manual checks', async () => {
  const query = vi.fn(async () => ({ available: false, version: APPLICATION_VERSION }));
  const store = { get: vi.fn().mockResolvedValueOnce({}).mockResolvedValue({ checkOnStart: true, checkedAt: Date.now() }), checked: vi.fn() };
  const checker = new UpdateChecker(store, query);
  expect(await checker.check(true)).toBeNull();
  expect(await checker.check(true)).toBeNull();
  expect(query).not.toHaveBeenCalled();
  await Promise.all([checker.check(false), checker.check(false)]);
  expect(query).toHaveBeenCalledOnce();
});

it('skips only the selected version on automatic checks and still permits manual checks', async () => {
  const store = { get: vi.fn().mockResolvedValue({ checkOnStart: true, skipped: '0.1.3' }), checked: vi.fn() };
  const query = vi.fn().mockResolvedValue({ available: true, version: '0.1.3' });
  const checker = new UpdateChecker(store, query);
  expect(await checker.check(true)).toBeNull();
  expect((await checker.check(false))?.version).toBe('0.1.3');
  query.mockResolvedValueOnce({ available: true, version: '0.1.4' });
  expect((await checker.check(true))?.version).toBe('0.1.4');
});

it('retries after a failed request without reporting success', async () => {
  const store = { get: vi.fn().mockResolvedValue({ checkOnStart: true }), checked: vi.fn() };
  const query = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ available: true, version: '1.0.0' });
  const checker = new UpdateChecker(store, query);
  await expect(checker.check(true)).rejects.toThrow('timeout');
  expect(store.checked).not.toHaveBeenCalled();
  expect((await checker.check(true))?.available).toBe(true);
});
