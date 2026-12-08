import { app, BrowserWindow, Menu } from 'electron';
import path from 'node:path';
import { WorkerManager } from './workerManager';
import { registerIpcHandlers } from './ipcHandlers';

let mainWindow: BrowserWindow | null = null;
const workerManager = new WorkerManager();

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1200,
    minHeight: 740,
    backgroundColor: '#020617',
    title: 'BaseStation-Inspector · 通信基站离线静态核查与级联拓扑平台',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Hide default menu bar for a clean desktop engineering workbench feel
  Menu.setApplicationMenu(null);

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  registerIpcHandlers(workerManager, () => mainWindow);
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', async (event) => {
  if (workerManager.getWorkerPid() !== null) {
    event.preventDefault();
    await workerManager.destroyWorker();
    app.quit();
  }
});

app.on('window-all-closed', async () => {
  await workerManager.destroyWorker();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
