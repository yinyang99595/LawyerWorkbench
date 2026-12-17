import { describe, expect, it } from 'vitest';
import {
  WorkspaceGateDrainingError,
  WorkspaceLockUpgradeError,
  WorkspaceMaintenanceGate
} from './workspace-maintenance-gate';

describe('WorkspaceMaintenanceGate', () => {
  it('waits for active shared operations and blocks later shared work behind maintenance', async () => {
    const gate = new WorkspaceMaintenanceGate();
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstBarrier = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const first = gate.withShared(async () => {
      events.push('shared-1-start');
      await firstBarrier;
      events.push('shared-1-end');
    });
    await nextTurn();
    const maintenance = gate.withExclusive(async () => { events.push('exclusive'); });
    const second = gate.withShared(async () => { events.push('shared-2'); });
    await nextTurn();
    expect(events).toEqual(['shared-1-start']);

    releaseFirst();
    await Promise.all([first, maintenance, second]);
    expect(events).toEqual(['shared-1-start', 'shared-1-end', 'exclusive', 'shared-2']);
  });

  it('reuses an exclusive token for internal shared calls without deadlock', async () => {
    const gate = new WorkspaceMaintenanceGate();

    await expect(gate.withExclusive(async (exclusiveToken) => {
      expect(exclusiveToken.mode).toBe('exclusive');
      await gate.withShared(async (internalToken) => {
        expect(internalToken).toBe(exclusiveToken);
      });
      return 'done';
    })).resolves.toBe('done');
  });

  it('rejects lock upgrades and nested exclusive acquisition', async () => {
    const gate = new WorkspaceMaintenanceGate();

    await expect(gate.withShared(() => gate.withExclusive(() => undefined))).rejects.toBeInstanceOf(WorkspaceLockUpgradeError);
    await expect(gate.withExclusive(() => gate.withExclusive(() => undefined))).rejects.toBeInstanceOf(WorkspaceLockUpgradeError);
  });

  it('does not release a token while an unawaited nested operation is still running', async () => {
    const gate = new WorkspaceMaintenanceGate();
    const events: string[] = [];
    let finishNested!: () => void;
    const nestedBarrier = new Promise<void>((resolve) => { finishNested = resolve; });

    const shared = gate.withShared(() => {
      void gate.withShared(async () => {
        events.push('nested-start');
        await nestedBarrier;
        events.push('nested-end');
      });
      events.push('root-end');
    });
    await nextTurn();
    const maintenance = gate.withExclusive(() => { events.push('exclusive'); });
    await nextTurn();
    expect(events).toEqual(['root-end', 'nested-start']);

    finishNested();
    await Promise.all([shared, maintenance]);
    expect(events).toEqual(['root-end', 'nested-start', 'nested-end', 'exclusive']);
  });

  it('propagates an unawaited nested operation failure to the root token', async () => {
    const gate = new WorkspaceMaintenanceGate();

    await expect(gate.withShared(() => {
      void gate.withShared(async () => { throw new Error('nested persistence failed'); });
    })).rejects.toThrow('nested persistence failed');
  });

  it('drains active work, rejects new operations and reaches idle', async () => {
    const gate = new WorkspaceMaintenanceGate();
    let finish!: () => void;
    const barrier = new Promise<void>((resolve) => { finish = resolve; });
    const active = gate.withShared(() => barrier);
    await nextTurn();

    gate.beginDraining();
    await expect(gate.withShared(() => undefined)).rejects.toBeInstanceOf(WorkspaceGateDrainingError);
    let idle = false;
    const waiting = gate.waitForIdle().then(() => { idle = true; });
    await nextTurn();
    expect(idle).toBe(false);
    finish();
    await Promise.all([active, waiting]);
    expect(idle).toBe(true);
  });
});

function nextTurn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
