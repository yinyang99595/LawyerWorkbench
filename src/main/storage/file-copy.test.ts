import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LocalFileStorageService } from './file-storage-service';
import { cleanupPreviews, fileCopy } from './file-copy';

const openPath = vi.fn();
const showSaveDialog = vi.fn();
vi.mock('electron', () => ({ shell: { openPath }, dialog: { showSaveDialog } }));
let temp: string;
let root: string;
let original: string;
let files: LocalFileStorageService;
const record = { storageKey: 'objects/aa/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', originalFileName: '测试.txt', fileSize: 3, sha256: createHash('sha256').update('abc').digest('hex') };

beforeEach(async () => {
  vi.resetAllMocks();
  temp = await mkdtemp(join(tmpdir(), 'plw-copies-'));
  root = join(temp, 'workspace');
  files = new LocalFileStorageService(join(root, 'files'));
  original = files.getFilePath(record.storageKey);
  await mkdir(join(root, 'files', 'objects', 'aa'), { recursive: true });
  await writeFile(original, 'abc');
});
afterEach(async () => { await rm(temp, { recursive: true, force: true }); });

it('opens separate read-only copies with a real extension and cleans only owned previews', async () => {
  await fileCopy(files, record, false);
  await fileCopy(files, record, false);
  const [first, second] = openPath.mock.calls.map(call => call[0]);
  expect(first).not.toEqual(second);
  expect(first).not.toBe(original);
  expect(first).toMatch(/\.txt$/);
  expect((await stat(first)).mode & 0o222).toBe(0);
  expect((await stat(first, { bigint: true })).ino).not.toEqual((await stat(original, { bigint: true })).ino);
  expect(await readFile(first, 'utf8')).toBe('abc');
  const other = join(root, '.previews', 'unrelated.txt');
  await writeFile(other, 'keep');
  await cleanupPreviews(root);
  expect(await readdir(join(root, '.previews'))).toEqual(['unrelated.txt']);
  expect(await readFile(original, 'utf8')).toBe('abc');
});

it.each(['size', 'hash', 'missing', 'extension', 'handler'])('fails safely for %s', async reason => {
  const source = { ...record };
  if (reason === 'size') source.fileSize++;
  if (reason === 'hash') await writeFile(original, 'xyz');
  if (reason === 'missing') await rm(original);
  if (reason === 'extension') source.originalFileName = 'bad.exe';
  if (reason === 'handler') openPath.mockResolvedValueOnce('cannot open');
  await expect(fileCopy(files, source, false)).rejects.toThrow();
  expect(openPath).toHaveBeenCalledTimes(reason === 'handler' ? 1 : 0);
  if (reason !== 'extension') expect(await readdir(join(root, '.previews'))).toEqual([]);
});

it.each(['cancel', 'existing', 'workspace', 'different-extension', 'success'])('handles export %s without modifying the original', async reason => {
  const filePath = join(reason === 'workspace' ? root : temp, reason === 'different-extension' ? 'copy.exe' : 'copy.txt');
  showSaveDialog.mockResolvedValue({ filePath, canceled: reason === 'cancel' });
  if (reason === 'existing') await writeFile(filePath, 'keep');
  const operation = fileCopy(files, record, true);
  if (reason === 'cancel') await expect(operation).resolves.toBe(false);
  else if (reason === 'success') {
    await expect(operation).resolves.toBe(true);
    expect(await readFile(filePath, 'utf8')).toBe('abc');
    await writeFile(filePath, 'editable');
  } else await expect(operation).rejects.toThrow();
  if (reason === 'existing') expect(await readFile(filePath, 'utf8')).toBe('keep');
  expect(await readFile(original, 'utf8')).toBe('abc');
  expect(openPath).not.toHaveBeenCalled();
});
