import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  matchesWindowsVolume,
  WindowsWorkspacePathSafety,
  WorkspacePathSafetyError,
  type WindowsAclInspector
} from './workspace-path-safety';

const roots: string[] = [];
const safeAcl: WindowsAclInspector = {
  inspect: async () => ({ ownerSid: 'current', currentUserSid: 'current', broadWriteAllowed: false, reparsePoint: false })
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('WindowsWorkspacePathSafety', () => {
  it('accepts a stable ordinary directory', async () => {
    const root = await temporaryRoot();
    const workspace = join(root, 'workspace');
    await mkdir(workspace);
    const policy = new WindowsWorkspacePathSafety(null, safeAcl);

    await expect(policy.validateExisting(workspace)).resolves.toBe(workspace);
  });

  it('rejects a junction or symbolic link in the workspace path', async () => {
    const root = await temporaryRoot();
    const target = join(root, 'target');
    const linked = join(root, 'linked');
    await mkdir(target);
    await symlink(target, linked, process.platform === 'win32' ? 'junction' : 'dir');
    const policy = new WindowsWorkspacePathSafety(null, safeAcl);

    await expect(policy.validateExisting(linked)).rejects.toBeInstanceOf(WorkspacePathSafetyError);
  });

  it('fails closed when broad Windows write permissions are reported', async () => {
    const root = await temporaryRoot();
    const unsafeAcl: WindowsAclInspector = {
      inspect: async () => ({ ownerSid: 'current', currentUserSid: 'current', broadWriteAllowed: true, reparsePoint: false })
    };
    const policy = new WindowsWorkspacePathSafety(null, unsafeAcl);

    if (process.platform === 'win32') {
      await expect(policy.validateExisting(root)).rejects.toThrow('其他普通 Windows 用户写入');
    }
  });

  it.runIf(process.platform === 'win32')('reads the real owner and ACL of a private temporary directory', async () => {
    const root = await temporaryRoot();
    const policy = new WindowsWorkspacePathSafety(null);

    await expect(policy.validateExisting(root)).resolves.toBe(root);
  });
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'plw-path-safety-'));
  roots.push(root);
  return root;
}

describe('Windows volume identity when path stats omit dev', () => {
  const path = { dev: 0n, ino: 15199648742416505n };
  const file = { ...path, dev: 1491380869n };
  const root = { dev: file.dev, ino: 1n };
  it('accepts matching independent handles on the verified volume', () => {
    expect(matchesWindowsVolume(path, file, path, root, file)).toBe(true);
  });
  it.each([
    [path, file, path, { ...root, dev: 0n }, file],
    [path, file, path, { ...root, dev: 2n }, file],
    [path, file, path, root, { ...file, dev: 2n }],
    [path, file, file, root, file],
    [path, file, { ...path, ino: path.ino + 1n }, root, file],
    [path, file, path, root, { ...file, ino: file.ino + 1n }],
    [path, path, path, root, path]
  ])('rejects incomplete or conflicting identities %#', (before, opened, after, volume, reopened) => {
    expect(matchesWindowsVolume(before, opened, after, volume, reopened)).toBe(false);
  });
});
