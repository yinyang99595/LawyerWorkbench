import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { ApplicationShutdownCoordinator } from './application-shutdown-coordinator';
import { WindowCloseCoordinator } from './window-close-coordinator';

class FakeWindow extends EventEmitter {
  public readonly webContents = { id: 3, send: vi.fn(), isDestroyed: () => false };
  public destroyed = false;
  public close(): void {
    const closeEvent = { preventDefault: vi.fn() };
    this.emit('close', closeEvent);
    if (!closeEvent.preventDefault.mock.calls.length) { this.destroyed = true; this.emit('closed'); }
  }
  public isDestroyed(): boolean { return this.destroyed; }
}

function nextTurn(): Promise<void> { return new Promise((resolve) => setTimeout(resolve, 0)); }

function createFixture(dialogChoice = 1, closeTimeout = 60_000) {
  const calls: string[] = [];
  const window = new FakeWindow();
  const dialog = { showMessageBoxSync: vi.fn(() => dialogChoice) };
  const close = new WindowCloseCoordinator(window as never, dialog as never, closeTimeout);
  close.install();
  const lifecycle = { current: undefined as ApplicationShutdownCoordinator | undefined };
  const requestAppQuit = vi.fn(() => lifecycle.current?.handleBeforeQuit({ preventDefault: vi.fn() }));
  const shutdown = new ApplicationShutdownCoordinator(
    () => window.destroyed ? undefined : window,
    {
      beginDraining: () => calls.push('draining'),
      waitForIdle: async () => { calls.push('idle'); },
      closeDatabase: async () => { calls.push('database'); },
      releaseWorkspaceLock: async () => { calls.push('lock'); }
    },
    requestAppQuit
  );
  lifecycle.current = shutdown;
  window.once('closed', () => shutdown.handleWindowClosed());
  return { calls, window, close, dialog, shutdown, requestAppQuit };
}

describe('application shutdown coordinator', () => {
  it('starts draining only after a clean close decision and releases resources in order', async () => {
    const fixture = createFixture();
    const beforeQuit = { preventDefault: vi.fn() };
    fixture.shutdown.handleBeforeQuit(beforeQuit);
    expect(beforeQuit.preventDefault).toHaveBeenCalledOnce();
    expect(fixture.calls).toEqual([]);
    fixture.close.handleRendererResponse(3, { requestId: 1, state: 'clean' });
    await nextTurn();
    expect(fixture.calls).toEqual(['draining', 'idle', 'database', 'lock']);
    expect(fixture.requestAppQuit).toHaveBeenCalledTimes(2);
    fixture.close.dispose();
  });

  it('does not drain resources when dirty confirmation continues editing', async () => {
    const fixture = createFixture(0);
    fixture.shutdown.handleBeforeQuit({ preventDefault: vi.fn() });
    fixture.close.handleRendererResponse(3, { requestId: 1, state: 'dirty' });
    await nextTurn();
    expect(fixture.window.destroyed).toBe(false);
    expect(fixture.calls).toEqual([]);
    fixture.close.dispose();
  });

  it('drains in order after dirty confirmation discards changes', async () => {
    const fixture = createFixture(1);
    fixture.shutdown.handleBeforeQuit({ preventDefault: vi.fn() });
    fixture.close.handleRendererResponse(3, { requestId: 1, state: 'dirty' });
    await nextTurn();
    expect(fixture.calls).toEqual(['draining', 'idle', 'database', 'lock']);
    fixture.close.dispose();
  });

  it('does not drain while saving or after a renderer timeout', async () => {
    const saving = createFixture();
    saving.shutdown.handleBeforeQuit({ preventDefault: vi.fn() });
    saving.close.handleRendererResponse(3, { requestId: 1, state: 'saving' });
    await nextTurn();
    expect(saving.calls).toEqual([]);
    saving.close.dispose();

    vi.useFakeTimers();
    const timeout = createFixture(1, 10);
    timeout.shutdown.handleBeforeQuit({ preventDefault: vi.fn() });
    vi.advanceTimersByTime(10);
    expect(timeout.calls).toEqual([]);
    timeout.close.dispose(); vi.useRealTimers();
  });

  it('does not repeat cleanup after later quit requests', async () => {
    const fixture = createFixture();
    fixture.shutdown.handleBeforeQuit({ preventDefault: vi.fn() });
    fixture.close.handleRendererResponse(3, { requestId: 1, state: 'clean' });
    await nextTurn();
    fixture.shutdown.handleBeforeQuit({ preventDefault: vi.fn() });
    await nextTurn();
    expect(fixture.calls).toEqual(['draining', 'idle', 'database', 'lock']);
    fixture.close.dispose();
  });
});
