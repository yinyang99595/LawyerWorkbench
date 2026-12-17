import { windowCloseResponseSchema, type WindowCloseResponse, type WindowCloseCoordinator } from './window-close-coordinator';

interface CloseResponseEvent {
  senderFrame?: { url?: string } | null;
  sender: { id: number };
}

interface IpcMainCloseResponseRouter {
  on(channel: string, listener: (event: CloseResponseEvent, payload: unknown) => void): unknown;
  removeListener(channel: string, listener: (event: CloseResponseEvent, payload: unknown) => void): unknown;
}

interface CurrentWindow {
  webContents: { id: number };
}

export function registerWindowCloseResponseRouter(options: {
  ipcMain: IpcMainCloseResponseRouter;
  getCurrentWindow(): CurrentWindow | undefined;
  getCoordinator(): WindowCloseCoordinator | undefined;
  assertAllowedSender(url: string | undefined): void;
}): () => void {
  const listener = (event: CloseResponseEvent, payload: unknown) => {
    try {
      options.assertAllowedSender(event.senderFrame?.url);
    } catch {
      return;
    }
    const parsed = windowCloseResponseSchema.safeParse(payload);
    const currentWindow = options.getCurrentWindow();
    if (!parsed.success || event.sender.id !== currentWindow?.webContents.id) return;
    options.getCoordinator()?.handleRendererResponse(event.sender.id, parsed.data as WindowCloseResponse);
  };
  options.ipcMain.on('system:close-response', listener);
  return () => options.ipcMain.removeListener('system:close-response', listener);
}
