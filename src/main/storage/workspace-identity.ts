import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  APPLICATION_ID,
  APPLICATION_VERSION,
  PACKAGE_NAME,
  PRODUCT_NAME,
  WORKSPACE_IDENTITY_FORMAT_VERSION,
  WORKSPACE_LAYOUT_VERSION,
  type WorkspaceEnvironment
} from '../../shared/application-identity';

const checksumSchema = z.string().regex(/^[a-f0-9]{64}$/);

const workspaceIdentityPayloadSchema = z.object({
  identityFormatVersion: z.literal(WORKSPACE_IDENTITY_FORMAT_VERSION),
  workspaceId: z.string().uuid(),
  applicationId: z.literal(APPLICATION_ID),
  packageName: z.literal(PACKAGE_NAME),
  productName: z.literal(PRODUCT_NAME),
  environment: z.enum(['production', 'development', 'test']),
  workspaceLayoutVersion: z.number().int().positive(),
  schemaVersion: z.number().int().nonnegative(),
  minimumReaderVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  lastWriterVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

const workspaceIdentitySchema = workspaceIdentityPayloadSchema.extend({ checksum: checksumSchema });

const workspaceLocatorPayloadSchema = z.object({
  identityFormatVersion: z.literal(WORKSPACE_IDENTITY_FORMAT_VERSION),
  workspaceId: z.string().uuid(),
  applicationId: z.literal(APPLICATION_ID),
  environment: z.enum(['production', 'development', 'test']),
  dataRoot: z.string().min(1),
  updatedAt: z.string().datetime()
});

const workspaceLocatorSchema = workspaceLocatorPayloadSchema.extend({ checksum: checksumSchema });

export type WorkspaceIdentity = z.infer<typeof workspaceIdentitySchema>;
export type WorkspaceLocator = z.infer<typeof workspaceLocatorSchema>;

export class WorkspaceIdentityError extends Error {}

export class WorkspaceIdentityStore {
  public getMarkerPath(dataRoot: string): string {
    return join(dataRoot, 'workspace.json');
  }

  public async readMarker(dataRoot: string): Promise<WorkspaceIdentity | null> {
    return readCheckedJson(this.getMarkerPath(dataRoot), workspaceIdentityPayloadSchema, workspaceIdentitySchema, '工作区身份文件');
  }

  public async readLocator(locatorPath: string): Promise<WorkspaceLocator | null> {
    return readCheckedJson(locatorPath, workspaceLocatorPayloadSchema, workspaceLocatorSchema, '工作区定位文件');
  }

  public async createMarker(input: {
    dataRoot: string;
    environment: WorkspaceEnvironment;
    schemaVersion: number;
    workspaceId?: string;
  }): Promise<WorkspaceIdentity> {
    const now = new Date().toISOString();
    const payload = workspaceIdentityPayloadSchema.parse({
      identityFormatVersion: WORKSPACE_IDENTITY_FORMAT_VERSION,
      workspaceId: input.workspaceId ?? randomUUID(),
      applicationId: APPLICATION_ID,
      packageName: PACKAGE_NAME,
      productName: PRODUCT_NAME,
      environment: input.environment,
      workspaceLayoutVersion: WORKSPACE_LAYOUT_VERSION,
      schemaVersion: input.schemaVersion,
      minimumReaderVersion: APPLICATION_VERSION,
      lastWriterVersion: APPLICATION_VERSION,
      createdAt: now,
      updatedAt: now
    });
    const marker = withChecksum(payload);
    await atomicWriteJson(this.getMarkerPath(input.dataRoot), marker);
    return marker;
  }

  public async updateMarkerVersions(dataRoot: string, schemaVersion: number): Promise<WorkspaceIdentity> {
    const current = await this.readMarker(dataRoot);
    if (!current) {
      throw new WorkspaceIdentityError('工作区身份文件不存在。');
    }
    const payload = workspaceIdentityPayloadSchema.parse({
      ...withoutChecksum(current),
      schemaVersion,
      lastWriterVersion: APPLICATION_VERSION,
      updatedAt: new Date().toISOString()
    });
    const next = withChecksum(payload);
    await atomicWriteJson(this.getMarkerPath(dataRoot), next);
    return next;
  }

  public async writeLocator(locatorPath: string, identity: WorkspaceIdentity, dataRoot: string): Promise<WorkspaceLocator> {
    const payload = workspaceLocatorPayloadSchema.parse({
      identityFormatVersion: WORKSPACE_IDENTITY_FORMAT_VERSION,
      workspaceId: identity.workspaceId,
      applicationId: APPLICATION_ID,
      environment: identity.environment,
      dataRoot,
      updatedAt: new Date().toISOString()
    });
    const locator = withChecksum(payload);
    await atomicWriteJson(locatorPath, locator);
    return locator;
  }

  public assertCompatible(identity: WorkspaceIdentity, environment: WorkspaceEnvironment): void {
    if (identity.environment !== environment) {
      throw new WorkspaceIdentityError(`工作区属于${environmentLabel(identity.environment)}环境，当前程序不得打开。`);
    }
    if (identity.workspaceLayoutVersion > WORKSPACE_LAYOUT_VERSION) {
      throw new WorkspaceIdentityError('工作区数据布局版本高于当前程序支持范围。');
    }
    if (compareVersions(identity.minimumReaderVersion, APPLICATION_VERSION) > 0) {
      throw new WorkspaceIdentityError(`工作区要求 ${identity.minimumReaderVersion} 或更高版本，当前版本不得写入。`);
    }
  }

  public assertLocatorMatches(locator: WorkspaceLocator, identity: WorkspaceIdentity, canonicalRoot: string): void {
    if (
      locator.workspaceId !== identity.workspaceId ||
      locator.environment !== identity.environment ||
      locator.dataRoot.toLocaleLowerCase('en-US') !== canonicalRoot.toLocaleLowerCase('en-US')
    ) {
      throw new WorkspaceIdentityError('工作区定位文件与工作区身份不一致。');
    }
  }
}

function withChecksum<T extends Record<string, unknown>>(payload: T): T & { checksum: string } {
  return { ...payload, checksum: checksum(payload) };
}

function withoutChecksum<T extends { checksum: string }>(value: T): Omit<T, 'checksum'> {
  const { checksum: storedChecksum, ...payload } = value;
  void storedChecksum;
  return payload;
}

async function readCheckedJson<Payload extends Record<string, unknown>, Result extends Payload & { checksum: string }>(
  path: string,
  payloadSchema: z.ZodType<Payload>,
  resultSchema: z.ZodType<Result>,
  label: string
): Promise<Result | null> {
  let contents: string;
  try {
    contents = await readFile(path, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }
    throw new WorkspaceIdentityError(`${label}无法读取。`);
  }

  try {
    const value = resultSchema.parse(JSON.parse(contents));
    const payload = payloadSchema.parse(withoutChecksum(value));
    if (checksum(payload) !== value.checksum) {
      throw new Error('checksum mismatch');
    }
    return value;
  } catch {
    throw new WorkspaceIdentityError(`${label}已损坏，已停止启动以保护数据。`);
  }
}

function checksum(payload: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function atomicWriteJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  const handle = await open(temporaryPath, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify(value, null, 2), 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(temporaryPath, path);
    await syncDirectory(dirname(path));
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

async function syncDirectory(path: string): Promise<void> {
  try {
    const handle = await open(path, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Windows may reject opening directory handles through Node; the file itself was already flushed.
  }
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split('.').map(Number);
  const rightParts = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

function environmentLabel(environment: WorkspaceEnvironment): string {
  return { production: '正式', development: '开发', test: '测试' }[environment];
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
