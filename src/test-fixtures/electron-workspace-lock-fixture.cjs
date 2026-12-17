const { app } = require('electron');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = process.env.PLW_ELECTRON_LOCK_ROOT;
const workspaceId = process.env.PLW_ELECTRON_LOCK_WORKSPACE_ID;
const mode = process.env.PLW_ELECTRON_LOCK_MODE;
if (!root || !workspaceId || !mode) {
  process.exit(90);
}

mkdirSync(root, { recursive: true });
app.setPath('userData', join(root, `electron-profile-${process.pid}`));

app.whenReady().then(async () => {
  const { WorkspaceProcessLock, WorkspaceInUseError } = require(join(
    process.cwd(), 'dist-electron', 'main', 'storage', 'workspace-process-lock.js'
  ));
  try {
    const lock = await WorkspaceProcessLock.acquire({ dataRoot: root, workspaceId, environment: 'test' });
    writeFileSync(join(root, `${mode}.result`), 'acquired');
    if (mode === 'hold') {
      setInterval(() => undefined, 1000);
      return;
    }
    await lock.release();
    app.exit(0);
  } catch (error) {
    if (error instanceof WorkspaceInUseError) {
      writeFileSync(join(root, `${mode}.result`), 'blocked');
      app.exit(23);
      return;
    }
    writeFileSync(join(root, `${mode}.result`), error instanceof Error ? error.message : 'unknown');
    app.exit(91);
  }
});
