import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { WindowCloseCoordinator } from './window-close-coordinator';
import { registerWindowCloseResponseRouter } from './window-close-ipc-router';

class FakeIpcMain {
  private readonly events = new EventEmitter();
  public on(channel: string, listener: (...args: never[]) => void): void { this.events.on(channel, listener); }
  public removeListener(channel: string, listener: (...args: never[]) => void): void { this.events.removeListener(channel, listener); }
  public emitResponse(event: { senderFrame?: { url?: string }; sender: { id: number } }, payload: unknown): void { this.events.emit('system:close-response', event, payload); }
}

class FakeWindow extends EventEmitter {
  public readonly webContents = { id: 7, send: vi.fn(), isDestroyed: () => false };
  public readonly close = vi.fn(() => this.emitClose());
  public isDestroyed(): boolean { return false; }
  public emitClose(): void { const event = { preventDefault: vi.fn() }; this.emit('close', event); }
}

function createFixture() {
  const ipcMain = new FakeIpcMain();
  const window = new FakeWindow();
  const dialog = { showMessageBoxSync: vi.fn(() => 1) };
  const coordinator = new WindowCloseCoordinator(window as never, dialog as never, 60_000);
  coordinator.install();
  const assertAllowedSender = vi.fn((url: string | undefined) => { if (url !== 'file:///app/index.html') throw new Error('blocked'); });
  const unregister = registerWindowCloseResponseRouter({ ipcMain, getCurrentWindow: () => window as never, getCoordinator: () => coordinator, assertAllowedSender });
  return { ipcMain, window, coordinator, assertAllowedSender, unregister };
}

describe('window close IPC router', () => {
  it('forwards only a valid current-window response into the pending coordinator request', () => {
    const { ipcMain, window, coordinator, unregister } = createFixture();
    window.emitClose();
    ipcMain.emitResponse({ senderFrame: { url: 'file:///app/index.html' }, sender: { id: 7 } }, { requestId: 1, state: 'clean' });
    expect(window.close).toHaveBeenCalledOnce();
    coordinator.dispose(); unregister();
  });

  it('rejects invalid URL, wrong sender and invalid Zod payload without changing pending close state', () => {
    const { ipcMain, window, coordinator, assertAllowedSender, unregister } = createFixture();
    window.emitClose();
    ipcMain.emitResponse({ senderFrame: { url: 'https://example.test' }, sender: { id: 7 } }, { requestId: 1, state: 'clean' });
    ipcMain.emitResponse({ senderFrame: { url: 'file:///app/index.html' }, sender: { id: 9 } }, { requestId: 1, state: 'clean' });
    ipcMain.emitResponse({ senderFrame: { url: 'file:///app/index.html' }, sender: { id: 7 } }, { requestId: 'bad', state: 'discard' });
    expect(assertAllowedSender).toHaveBeenCalledTimes(3);
    expect(window.close).not.toHaveBeenCalled();
    ipcMain.emitResponse({ senderFrame: { url: 'file:///app/index.html' }, sender: { id: 7 } }, { requestId: 1, state: 'clean' });
    expect(window.close).toHaveBeenCalledOnce();
    coordinator.dispose(); unregister();
  });

  it('does not allow stale or duplicate responses to authorize another close', () => {
    const { ipcMain, window, coordinator, unregister } = createFixture();
    window.emitClose();
    ipcMain.emitResponse({ senderFrame: { url: 'file:///app/index.html' }, sender: { id: 7 } }, { requestId: 2, state: 'clean' });
    expect(window.close).not.toHaveBeenCalled();
    ipcMain.emitResponse({ senderFrame: { url: 'file:///app/index.html' }, sender: { id: 7 } }, { requestId: 1, state: 'dirty' });
    expect(window.close).toHaveBeenCalledOnce();
    ipcMain.emitResponse({ senderFrame: { url: 'file:///app/index.html' }, sender: { id: 7 } }, { requestId: 1, state: 'clean' });
    expect(window.close).toHaveBeenCalledOnce();
    coordinator.dispose(); unregister();
  });
});
