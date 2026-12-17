import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export interface ApplicationDirectories {
  root: string;
  database: string;
  files: string;
  backups: string;
  exports: string;
  logs: string;
}

export function getApplicationDirectories(dataRoot: string): ApplicationDirectories {
  const root = resolve(dataRoot);
  return {
    root,
    database: join(root, 'data'),
    files: join(root, 'files'),
    backups: join(root, 'backups'),
    exports: join(root, 'exports'),
    logs: join(root, 'logs')
  };
}

export async function ensureApplicationDirectories(dataRoot: string): Promise<ApplicationDirectories> {
  const directories = getApplicationDirectories(dataRoot);
  await Promise.all(Object.values(directories).map((directory) => mkdir(directory, { recursive: true }))); 
  return directories;
}
