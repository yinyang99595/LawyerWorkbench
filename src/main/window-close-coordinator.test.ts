import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { WindowCloseCoordinator } from './window-close-coordinator';

class FakeWindow extends EventEmitter {
  public readonly webContents = { id: 11, send: vi.fn(), isDestroyed: () => false };
  public readonly close = vi.fn(() => this.emitClose());
  public isDestroyed(): boolean { return false; }
  public emitClose(): { preventDefault: ReturnType<typeof vi.fn> } {
    const event = { preventDefault: vi.fn() };
    this.emit('close', event);
    return event;
  }
}

function createFixture(timeoutMs = 60_000) {
  const window = new FakeWindow();
  const nativeDialog = { showMessageBoxSync: vi.fn(() => 0) };
  const coordinator = new WindowCloseCoordinator(window as never, nativeDialog as never, timeoutMs);
  coordinator.install();
  return { window, nativeDialog, coordinator };
}

describe('WindowCloseCoordinator', () => {
  it('allows a clean renderer response with a single close re-entry', () => {
    const { window, coordinator } = createFixture();
    const firstClose = window.emitClose();
    expect(firstClose.preventDefault).toHaveBeenCalledOnce();
    expect(window.webContents.send).toHaveBeenCalledWith('system:close-request', { requestId: 1 });
    expect(coordinator.handleRendererResponse(11, { requestId: 1, state: 'clean' })).toBe(true);
    expect(window.close).toHaveBeenCalledOnce();
    expect(window.webContents.send).toHaveBeenCalledOnce();
    coordinator.dispose();
  });

  it('keeps the window open when dirty confirmation chooses continue editing', () => {
    const { window, nativeDialog, coordinator } = createFixture();
    window.emitClose();
    nativeDialog.showMessageBoxSync.mockReturnValueOnce(0);
    coordinator.handleRendererResponse(11, { requestId: 1, state: 'dirty' });
    expect(window.close).not.toHaveBeenCalled();
    expect(nativeDialog.showMessageBoxSync).toHaveBeenCalledOnce();
    coordinator.dispose();
  });

  it('allows closing when dirty confirmation chooses discard and rejects stale responses', () => {
    const { window, nativeDialog, coordinator } = createFixture();
    window.emitClose();
    expect(coordinator.handleRendererResponse(99, { requestId: 1, state: 'dirty' })).toBe(false);
    nativeDialog.showMessageBoxSync.mockReturnValueOnce(1);
    expect(coordinator.handleRendererResponse(11, { requestId: 1, state: 'dirty' })).toBe(true);
    expect(window.close).toHaveBeenCalledOnce();
    expect(coordinator.handleRendererResponse(11, { requestId: 1, state: 'clean' })).toBe(false);
    coordinator.dispose();
  });

  it('does not offer discard while saving and ignores repeated close requests', () => {
    const { window, nativeDialog, coordinator } = createFixture();
    window.emitClose();
    window.emitClose();
    expect(window.webContents.send).toHaveBeenCalledOnce();
    coordinator.handleRendererResponse(11, { requestId: 1, state: 'saving' });
    expect(window.close).not.toHaveBeenCalled();
    expect(nativeDialog.showMessageBoxSync).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: '正在保存修改', buttons: ['继续编辑'] }));
    coordinator.dispose();
  });

  it('fails closed when the renderer does not respond before the timeout', () => {
    vi.useFakeTimers();
    const { window, nativeDialog, coordinator } = createFixture(10);
    window.emitClose();
    vi.advanceTimersByTime(10);
    expect(window.close).not.toHaveBeenCalled();
    expect(nativeDialog.showMessageBoxSync).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: '无法确认未保存状态' }));
    coordinator.dispose();
    vi.useRealTimers();
  });
});
