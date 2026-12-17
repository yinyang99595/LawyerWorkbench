import type { BrowserWindow, MessageBoxSyncOptions } from 'electron';
import { z } from 'zod';
import type { WindowCloseRequest, WindowCloseState } from '../shared/contracts';

export const windowCloseResponseSchema = z.object({
  requestId: z.number().int().positive(),
  state: z.enum(['clean', 'dirty', 'saving'])
});

export type WindowCloseResponse = z.infer<typeof windowCloseResponseSchema>;

interface NativeDialog {
  showMessageBoxSync(browserWindow: BrowserWindow, options: MessageBoxSyncOptions): number;
}

interface PendingCloseRequest extends WindowCloseRequest {
  timeout: ReturnType<typeof setTimeout>;
}

export class WindowCloseCoordinator {
  private allowClose = false;
  private nextRequestId = 1;
  private pending: PendingCloseRequest | undefined;

  public constructor(private readonly window: BrowserWindow, private readonly nativeDialog: NativeDialog, private readonly timeoutMs = 3_000, private readonly onCloseCancelled?: () => void) {}

  public install(): void {
    this.window.on('close', this.onClose);
  }

  public dispose(): void {
    this.window.removeListener('close', this.onClose);
    if (this.pending) clearTimeout(this.pending.timeout);
    this.pending = undefined;
  }

  public handleRendererResponse(senderId: number, response: WindowCloseResponse): boolean {
    if (!this.pending || response.requestId !== this.pending.requestId || senderId !== this.window.webContents.id) return false;
    clearTimeout(this.pending.timeout);
    this.pending = undefined;
    this.decide(response.state);
    return true;
  }

  private readonly onClose = (event: Electron.Event): void => {
    if (this.allowClose) {
      this.allowClose = false;
      return;
    }
    event.preventDefault();
    if (this.pending || this.window.webContents.isDestroyed()) return;
    const request: WindowCloseRequest = { requestId: this.nextRequestId++ };
    const timeout = setTimeout(() => this.handleTimeout(request.requestId), this.timeoutMs);
    this.pending = { ...request, timeout };
    this.window.webContents.send('system:close-request', request);
  };

  private decide(state: WindowCloseState): void {
    if (state === 'clean') {
      this.allowWindowClose();
      return;
    }
    if (state === 'saving') {
      this.nativeDialog.showMessageBoxSync(this.window, {
        type: 'info', title: '正在保存修改', message: '当前内容正在保存，保存完成前不能关闭窗口。', buttons: ['继续编辑'], defaultId: 0, noLink: true
      });
      this.onCloseCancelled?.();
      return;
    }
    const response = this.nativeDialog.showMessageBoxSync(this.window, {
      type: 'warning', title: '未保存的修改', message: '当前内容尚未保存，关闭后这些修改将会丢失。', buttons: ['继续编辑', '放弃修改'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (response === 1) this.allowWindowClose();
    else this.onCloseCancelled?.();
  }

  private handleTimeout(requestId: number): void {
    if (!this.pending || this.pending.requestId !== requestId) return;
    this.pending = undefined;
    if (!this.window.isDestroyed()) {
      this.nativeDialog.showMessageBoxSync(this.window, {
        type: 'warning', title: '无法确认未保存状态', message: '当前页面没有响应，窗口未关闭。请恢复页面响应后重试。', buttons: ['确定'], defaultId: 0, noLink: true
      });
    }
    this.onCloseCancelled?.();
  }

  private allowWindowClose(): void {
    this.allowClose = true;
    this.window.close();
  }
}
