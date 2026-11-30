import { BrowserWindow, app } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PANEL_PRELOAD = path.join(__dirname, '..', 'preload', 'windows.cjs');

function createPanelWindow({ page, width, height, title }) {
  const win = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    center: true,
    frame: false,
    transparent: false,
    backgroundColor: '#0b1017',
    hasShadow: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title,
    webPreferences: {
      preload: PANEL_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
      spellcheck: false
    }
  });

  win.setAlwaysOnTop(true, 'floating');
  win.setMenuBarVisibility(false);

  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  win.webContents.setZoomFactor(1);
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('cigar://app/')) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show();
      win.focus();
    }
  });

  void win.loadURL(`cigar://app/windows/${page}`);
  return win;
}

export function createPanels() {
  let introWindow = null;
  let statsWindow = null;
  let settingsWindow = null;

  function focusOrCreate(current, factory) {
    if (current && !current.isDestroyed()) {
      current.show();
      current.focus();
      return current;
    }
    return factory();
  }

  function openIntro() {
    introWindow = focusOrCreate(introWindow, () => {
      const win = createPanelWindow({
        page: 'intro.html',
        width: 500,
        height: 360,
        title: 'Cig Time · 操作提示'
      });
      win.once('closed', () => {
        if (introWindow === win) introWindow = null;
      });
      return win;
    });
    return introWindow;
  }

  function openStats() {
    statsWindow = focusOrCreate(statsWindow, () => {
      const win = createPanelWindow({
        page: 'stats.html',
        width: 460,
        height: 470,
        title: 'Cig Time · 统计'
      });
      win.once('closed', () => {
        if (statsWindow === win) statsWindow = null;
      });
      return win;
    });
    return statsWindow;
  }

  function openSettings() {
    settingsWindow = focusOrCreate(settingsWindow, () => {
      const win = createPanelWindow({
        page: 'settings.html',
        width: 460,
        height: 560,
        title: 'Cig Time · 设置'
      });
      win.once('closed', () => {
        if (settingsWindow === win) settingsWindow = null;
      });
      return win;
    });
    return settingsWindow;
  }

  return { openIntro, openStats, openSettings };
}
