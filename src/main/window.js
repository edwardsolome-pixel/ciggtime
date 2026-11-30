import { BrowserWindow, app, screen } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD_PATH = path.join(__dirname, '..', 'preload', 'preload.cjs');

function primaryWorkArea() {
  const { workArea } = screen.getPrimaryDisplay();
  return {
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height
  };
}

export async function createMainWindow({ isQuitting }) {
  const area = primaryWorkArea();

  const win = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    show: false,
    title: 'Cig Time',
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
      spellcheck: false
    }
  });

  win.setAlwaysOnTop(true, 'floating');
  win.setIgnoreMouseEvents(true);
  win.setMenuBarVisibility(false);

  if (!app.isPackaged) {
    win.webContents.on('console-message', (_event, ...args) => {
      const details = args[0];
      let message;
      if (details && typeof details === 'object') {
        message = details.message;
      } else if (typeof args[1] === 'string') {
        message = args[1];
      } else {
        message = args[2];
      }
      console.log('[renderer]', message);
    });
  }

  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  win.webContents.setZoomFactor(1);

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.showInactive();
  });

  const showFallback = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) win.showInactive();
  }, 2500);
  win.once('closed', () => clearTimeout(showFallback));

  win.on('close', (event) => {
    if (isQuitting()) return;
    event.preventDefault();
    win.hide();
  });

  const resizeOverlay = () => {
    if (win.isDestroyed()) return;
    win.setBounds(primaryWorkArea());
  };
  screen.on('display-metrics-changed', resizeOverlay);
  screen.on('display-added', resizeOverlay);
  screen.on('display-removed', resizeOverlay);
  win.once('closed', () => {
    screen.removeListener('display-metrics-changed', resizeOverlay);
    screen.removeListener('display-added', resizeOverlay);
    screen.removeListener('display-removed', resizeOverlay);
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('cigar://app/')) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());

  win.webContents.on('before-input-event', (event, input) => {
    const key = String(input.key ?? '').toLowerCase();
    const commandOrControl = input.control || input.meta;

    if (commandOrControl && ['+', '=', '-', '0'].includes(key)) {
      event.preventDefault();
      return;
    }
    if (key === 'f11') {
      event.preventDefault();
      return;
    }
    if (app.isPackaged) {
      if (key === 'f12' || (commandOrControl && (key === 'r' || key === 'i'))) {
        event.preventDefault();
      }
    }
  });

  await win.loadURL('cigar://app/index.html');

  return win;
}
