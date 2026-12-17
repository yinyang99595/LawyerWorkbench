interface ClosableWindow {
  isDestroyed(): boolean;
  close(): void;
}

interface BeforeQuitEvent {
  preventDefault(): void;
}

export interface ShutdownResources {
  beginDraining(): void;
  waitForIdle(): Promise<void>;
  closeDatabase(): Promise<void>;
  releaseWorkspaceLock(): Promise<void>;
}

export class ApplicationShutdownCoordinator {
  private shutdownStarted = false;
  private quitRequested = false;

  public constructor(private readonly getWindow: () => ClosableWindow | undefined, private readonly resources: ShutdownResources, private readonly requestAppQuit: () => void) {}

  public handleBeforeQuit(event: BeforeQuitEvent): void {
    if (this.shutdownStarted) return;
    const window = this.getWindow();
    if (window && !window.isDestroyed()) {
      event.preventDefault();
      this.quitRequested = true;
      window.close();
      return;
    }
    event.preventDefault();
    this.startShutdown();
  }

  public handleWindowClosed(): void {
    if (!this.quitRequested) return;
    this.quitRequested = false;
    this.requestAppQuit();
  }

  public cancelQuitRequest(): void {
    if (!this.shutdownStarted) this.quitRequested = false;
  }

  private startShutdown(): void {
    if (this.shutdownStarted) return;
    this.shutdownStarted = true;
    void (async () => {
      try {
        this.resources.beginDraining();
        await this.resources.waitForIdle();
        await this.resources.closeDatabase();
      } finally {
        await this.resources.releaseWorkspaceLock();
        this.requestAppQuit();
      }
    })();
  }
}
