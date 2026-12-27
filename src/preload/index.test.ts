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

  it('exposes assistant IPC and unsubscribes only its own event listener', async () => {
    const api = electronMock.contextBridge.exposeInMainWorld.mock.calls[0][1] as {
      assistant: {
        options(input: unknown): Promise<unknown>;
        send(input: unknown): Promise<unknown>;
        cancel(input: unknown): Promise<unknown>;
        history(input: unknown): Promise<unknown>;
        rebuildIndex(): Promise<unknown>;
        getRules(): Promise<unknown>;
        saveRules(input: unknown): Promise<unknown>;
        resetRules(): Promise<unknown>;
        onEvent(listener: (event: unknown) => void): () => void;
      };
    };
    const listener = vi.fn();
    const remove = api.assistant.onEvent(listener);
    const onCall = electronMock.ipcRenderer.on.mock.calls.find((call: unknown[]) => call[0] === 'assistant:event');
    expect(onCall).toBeTruthy();
    const handler = onCall?.[1] as (_event: unknown, payload: unknown) => void;
    handler({}, { type: 'delta', text: '你好' });
    expect(listener).toHaveBeenCalledWith({ type: 'delta', text: '你好' });
    remove();
    expect(electronMock.ipcRenderer.removeListener).toHaveBeenCalledWith('assistant:event', handler);
    await api.assistant.options({ caseId: null });
    await api.assistant.send({ requestId: 'r1' });
    await api.assistant.cancel({ requestId: 'r1' });
    await api.assistant.history({ scope: 'workspace' });
    await api.assistant.rebuildIndex();
    await api.assistant.getRules();
    await api.assistant.saveRules({ content: '自定义规则' });
    await api.assistant.resetRules();
    expect(electronMock.ipcRenderer.invoke.mock.calls).toEqual([
      ['assistant:options', { caseId: null }],
      ['assistant:send', { requestId: 'r1' }],
      ['assistant:cancel', { requestId: 'r1' }],
      ['assistant:history', { scope: 'workspace' }],
      ['assistant:rebuild-index', undefined],
      ['assistant:get-rules', undefined],
      ['assistant:save-rules', { content: '自定义规则' }],
      ['assistant:reset-rules', undefined]
    ]);
  });
});
