import { beforeEach, describe, expect, it, vi } from 'vitest';

const electronMock = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn(), send: vi.fn() }
}));

vi.mock('electron', () => electronMock);

describe('close-request preload adapter', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    await import('./index');
  });

  it('subscribes, forwards requestId, responds on the narrow channel and removes only its handler', () => {
    const api = electronMock.contextBridge.exposeInMainWorld.mock.calls[0][1] as { system: { onCloseRequested(listener: (request: { requestId: number }) => void): () => void; respondToClose(requestId: number, state: 'clean' | 'dirty' | 'saving'): void; } };
    const first = vi.fn(); const second = vi.fn();
    const removeFirst = api.system.onCloseRequested(first);
    const removeSecond = api.system.onCloseRequested(second);
    const firstHandler = electronMock.ipcRenderer.on.mock.calls[0][1] as (_event: unknown, payload: { requestId: number }) => void;
    const secondHandler = electronMock.ipcRenderer.on.mock.calls[1][1] as (_event: unknown, payload: { requestId: number }) => void;
    firstHandler({}, { requestId: 4 }); secondHandler({}, { requestId: 5 });
    expect(first).toHaveBeenCalledWith({ requestId: 4 }); expect(second).toHaveBeenCalledWith({ requestId: 5 });
    removeFirst();
    expect(electronMock.ipcRenderer.removeListener).toHaveBeenCalledWith('system:close-request', firstHandler);
    secondHandler({}, { requestId: 6 });
    expect(second).toHaveBeenLastCalledWith({ requestId: 6 });
    api.system.respondToClose(6, 'saving');
    expect(electronMock.ipcRenderer.send).toHaveBeenCalledWith('system:close-response', { requestId: 6, state: 'saving' });
    removeSecond();
  });
});
