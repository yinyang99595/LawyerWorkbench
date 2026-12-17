import { randomUUID, createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, link, lstat, mkdir, readdir, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FileStorageService } from './file-storage-service';

interface Source { storageKey: string; originalFileName: string; fileSize: number; sha256: string }
const supported = /^\.(pdf|docx?|xlsx?|pptx?|txt|jpe?g|png)$/i;

export async function cleanupPreviews(root: string) {
  const dir = join(root, '.previews');
  if ((await lstat(dir)).isSymbolicLink()) return;
  for (const file of await readdir(dir, { withFileTypes: true })) {
    if (!file.isFile() || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\./.test(file.name) || !supported.test(extname(file.name))) continue;
    const path = join(dir, file.name);
    const stat = await lstat(path);
    if (stat.nlink !== 1 || !stat.isFile()) continue;
    await unlink(path).catch(() => undefined);
  }
}

export async function fileCopy(files: FileStorageService, record: Source, exporting: boolean) {
  const { shell, dialog } = await import('electron');
  const ext = extname(record.originalFileName).toLowerCase();
  if (!supported.test(ext)) throw new Error('文件类型不受支持。');
  const root = await realpath(dirname(files.getRootDirectory()));
  let folder = join(root, '.previews');
  let destination: string | undefined;
  if (exporting) {
    const choice = await dialog.showSaveDialog({ title: '导出独立副本，请使用新文件名', defaultPath: basename(record.originalFileName) });
    if (choice.canceled || !choice.filePath) return false;
    destination = choice.filePath;
    folder = await realpath(dirname(destination));
    const rel = relative(root, folder);
    if ((!rel.startsWith('..' + sep) && rel !== '..' && !/^[a-z]:/i.test(rel)) ||
        extname(destination).toLowerCase() !== ext || basename(destination).includes(':')) {
      throw new Error('请在工作区外选择相同扩展名的新文件。');
    }
  } else {
    await mkdir(folder, { recursive: true });
    if ((await lstat(folder)).isSymbolicLink()) throw new Error('临时目录异常。');
  }
  const path = join(folder, randomUUID() + (exporting ? '.part' : ext));
  let keep = false;
  let owned = false;
  try {
    const original = files.getFilePath(record.storageKey);
    const source = await lstat(original);
    if (!source.isFile() || source.isSymbolicLink()) throw new Error('原文件不是普通文件。');
    const output = createWriteStream(path, { flags: 'wx', mode: 0o600 });
    output.once('open', () => { owned = true; });
    const stream = createReadStream(original);
    const hash = createHash('sha256');
    stream.on('data', chunk => hash.update(chunk));
    await pipeline(stream, output);
    if (stream.bytesRead !== record.fileSize || hash.digest('hex') !== record.sha256) {
      throw new Error('文件完整性校验失败，请核对备份。');
    }
    if (destination) {
      await link(path, destination);
    } else {
      await chmod(path, 0o400);
      if (await shell.openPath(path)) throw new Error('无法打开副本，请检查默认应用。');
      keep = true;
    }
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!code && error instanceof Error && error.message.startsWith('文件完整性')) throw error;
    if (code === 'ENOENT') throw new Error('原文件或目标目录缺失，请检查存储或备份。');
    if (code === 'EEXIST') throw new Error('同名文件已存在，请换一个文件名。');
    throw new Error('副本操作失败，请检查文件占用、权限、磁盘空间或默认应用。');
  } finally {
    if (owned && !keep) await unlink(path).catch(() => undefined);
  }
}
