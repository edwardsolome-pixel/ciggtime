import { app, BrowserWindow, Menu, net, screen, session } from 'electron';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installCigarProtocol } from './protocol.js';
import { createStore } from './store.js';
import { createMainWindow } from './window.js';
import { createTray } from './tray.js';
import { createPanels } from './panels.js';
import { registerIpc } from './ipc.js';
import { createUpdater } from './updater.js';
import { PARAMS } from '../renderer/core/params.js';

const APP_NAME = 'Cig Time';
const APP_ID = 'com.cigtime.desktop';
const LEGACY_APP_NAME = 'Cigar Time';

app.setName(APP_NAME);
const USER_DATA_DIR = path.join(app.getPath('appData'), APP_NAME);
const LEGACY_USER_DATA_DIR = path.join(
  app.getPath('appData'),
  LEGACY_APP_NAME
);
const UPDATE_DIR = path.join(USER_DATA_DIR, 'updates');
app.setPath('userData', USER_DATA_DIR);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RENDERER_ROOT = path.join(__dirname, '..', 'renderer');
const INPUT_PRELOAD = path.join(__dirname, '..', 'preload', 'input.cjs');

const HITBOX_POLL_MS = 35;
const HITBOX_PADDING = 12;

let win = null;
let trayHandle = null;
let panels = null;
let store = null;
let updater = null;
let isQuitting = false;
let pendingFlush = null;
let currentMode = 'cigarette';

let overlayHitboxes = [];
let hitboxTimer = null;
let inputWin = null;
let inputReady = false;
let inputPointerActive = false;
let cornerActive = false;
let autoHiddenReported = false;
let rendererSuspendable = false;
let runtimeState = 'running';
let suspendTimer = null;
let resumePromise = null;
let suspendCursor = { x: 0, y: 0 };
let suspendedBatteryTimer = null;
let suspendedBatteryActive = false;
let suspendedBatteryLastAt = 0;
let persistedMutationChain = Promise.resolve();
let lastVapePosition = null;
let pendingResumeMode = null;

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (isQuitting) return;
    if (runtimeState !== 'running' || !win || win.isDestroyed()) {
      void resumeOverlay('second-instance');
      return;
    }
    if (win.isMinimized()) win.restore();
    win.showInactive();
    trayHandle?.refresh();
  });

  app.on('before-quit', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      void requestQuit();
    }
  });

  app.on('window-all-closed', () => {
    // The tray keeps the app alive; quitting is explicit.
  });

  app.on('activate', () => {
    if (isQuitting) return;
    if (runtimeState !== 'running' || !win || win.isDestroyed()) {
      void resumeOverlay('activate');
      return;
    }
    win.showInactive();
    trayHandle?.refresh();
  });

  app.whenReady()
    .then(bootstrap)
    .catch((error) => {
      console.error('[main] Failed to start:', error);
      app.quit();
    });
}

async function bootstrap() {
  app.setAppUserModelId(APP_ID);
  Menu.setApplicationMenu(null);

  const defaultSession = session.defaultSession;
  defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  defaultSession.setPermissionCheckHandler(() => false);

  installCigarProtocol(RENDERER_ROOT);

  await migrateLegacyUserData();
  store = createStore(USER_DATA_DIR);
  panels = createPanels();
  updater = createUpdater({
    currentVersion: app.getVersion(),
    updateDir: UPDATE_DIR,
    fetchImpl: (url, init) => net.fetch(url, init),
    onStatus: broadcastUpdateStatus,
    onReady: (status, meta) => {
      if (isQuitting) return;
      if (status.trigger === 'startup' && !meta?.reused) {
        setTimeout(() => {
          if (isQuitting) return;
          void openSettingsPanel();
        }, 500);
      }
    }
  });

  registerIpc({
    getWindow: () => win,
    store,
    requestQuit,
    onFlushComplete: (mode) => {
      if (mode === 'cigarette' || mode === 'vape') {
        currentMode = mode;
        trayHandle?.refresh();
      }
      pendingFlush?.();
    },
    updateOverlayHitboxes,
    onModeChange: (mode) => {
      currentMode = mode;
      trayHandle?.refresh();
    },
    getStatsSummary,
    getSettings,
    applySettings,
    setIntroDismissed,
    getUpdateStatus: () => updater?.getStatus() ?? null,
    checkForUpdates: () => updater?.check({ trigger: 'manual' }),
    installUpdate: installReadyUpdate,
    onAutoHiddenChange: handleAutoHiddenChange,
    onSuspendableChange: handleSuspendableChange,
    getEphemeralState: () => {
      const mode = pendingResumeMode;
      pendingResumeMode = null;
      return {
        vapeRect: lastVapePosition ? { ...lastVapePosition } : null,
        mode
      };
    },
    onVapePosition: (rect) => {
      if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) return;
      lastVapePosition = {
        x: Math.round(rect.x),
        y: Math.round(rect.y)
      };
    },
    onInputEvent: handleInputEvent
  });

  win = await createMainWindow({ isQuitting: () => isQuitting });
  await createInputWindow();

  hitboxTimer = setInterval(updateOverlayInteractivity, HITBOX_POLL_MS);

  trayHandle = createTray({
    getWindow: () => win,
    toggleWindow,
    requestQuit,
    switchMode,
    getMode: () => currentMode,
    openStats: () => void openStatsPanel(),
    openSettings: () => void openSettingsPanel(),
    revealObjects: revealHiddenObjects
  });

  attachWindowHandlers(win);

  void maybeShowIntro();
  setTimeout(() => {
    void updater?.check({ trigger: 'startup' });
  }, 5000);
}

function isInCorner(cursor, area) {
  return (
    cursor.x >= area.x + area.width - 90 &&
    cursor.y >= area.y + area.height - 90
  );
}

function clearSuspendTimer() {
  if (suspendTimer) {
    clearTimeout(suspendTimer);
    suspendTimer = null;
  }
}

function suspendEligible() {
  if (isQuitting || runtimeState !== 'running') return false;
  if (!win || win.isDestroyed()) return false;
  const hiddenInTray = !win.isVisible();
  return autoHiddenReported || (hiddenInTray && rendererSuspendable);
}

function maybeScheduleSuspend(delayMs = 1200) {
  clearSuspendTimer();
  if (!suspendEligible()) return;
  suspendTimer = setTimeout(() => {
    suspendTimer = null;
    if (suspendEligible()) void suspendOverlay();
  }, delayMs);
}

function handleAutoHiddenChange(hidden) {
  autoHiddenReported = hidden;
  if (hidden) {
    inputPointerActive = false;
    cornerActive = false;
    hideInputWindow();
    maybeScheduleSuspend(1200);
  } else {
    clearSuspendTimer();
  }
}

function handleSuspendableChange(value) {
  rendererSuspendable = Boolean(value);
  if (rendererSuspendable) {
    maybeScheduleSuspend(900);
  } else if (!autoHiddenReported) {
    clearSuspendTimer();
  }
}

function mutatePersistedState(mutator) {
  if (!store) return Promise.resolve();
  const run = persistedMutationChain.then(async () => {
    const { state } = await store.loadGameState();
    const changed = await mutator(state);
    if (changed !== false) await store.saveGameState(state);
  });
  persistedMutationChain = run.catch(() => {});
  return run;
}

function persistSettingsPatch(patch) {
  return mutatePersistedState((state) => {
    state.settings = { ...state.settings, ...patch };
  });
}

function persistLastMode(mode) {
  return mutatePersistedState((state) => {
    state.lastMode = mode;
  });
}

async function tickSuspendedBattery() {
  if (!suspendedBatteryActive || !store) return;
  const now = Date.now();
  const dtMs = Math.max(0, now - suspendedBatteryLastAt);
  if (dtMs < 1000) return;
  suspendedBatteryLastAt = now;

  await mutatePersistedState((state) => {
    const vape = state.vape;
    if (
      vape.phase === 'charging' ||
      vape.podPct >= 100 ||
      vape.batteryPct <= 0
    ) {
      return false;
    }
    vape.batteryPct = Math.max(
      0,
      vape.batteryPct - (dtMs / PARAMS.vape.batteryLifeMs) * 100
    );
    if (vape.batteryPct <= 0) {
      vape.batteryPct = 0;
      vape.phase = 'dead';
    }
    return true;
  });
}

function startSuspendedBatteryDrain() {
  if (suspendedBatteryActive) return;
  suspendedBatteryActive = true;
  suspendedBatteryLastAt = Date.now();
  suspendedBatteryTimer = setInterval(() => {
    void tickSuspendedBattery().catch((error) => {
      console.warn('[main] suspended battery tick failed:', error?.message);
    });
  }, 60_000);
}

function stopSuspendedBatteryDrain() {
  suspendedBatteryActive = false;
  if (suspendedBatteryTimer) {
    clearInterval(suspendedBatteryTimer);
    suspendedBatteryTimer = null;
  }
}

async function suspendOverlay() {
  if (!suspendEligible() || runtimeState !== 'running') return;

  runtimeState = 'suspending';
  clearSuspendTimer();
  console.log('[main] Suspending idle overlay');

  try {
    await flushRenderer(700);
    if (isQuitting) {
      runtimeState = 'running';
      return;
    }

    try {
      await persistLastMode(currentMode);
    } catch (error) {
      console.warn('[main] failed to persist mode before suspend:', error?.message);
    }

    suspendCursor = screen.getCursorScreenPoint();
    cornerActive = isInCorner(
      suspendCursor,
      screen.getPrimaryDisplay().workArea
    );

    startSuspendedBatteryDrain();
    inputPointerActive = false;
    hideInputWindow();
    overlayHitboxes = [];

    if (inputWin && !inputWin.isDestroyed()) inputWin.destroy();
    inputWin = null;
    inputReady = false;

    if (win && !win.isDestroyed()) win.destroy();
    win = null;

    autoHiddenReported = false;
    rendererSuspendable = false;
    runtimeState = 'suspended';
    trayHandle?.refresh();
    console.log('[main] Idle overlay suspended');
  } catch (error) {
    console.error('[main] Failed to suspend overlay:', error);
    if (win && !win.isDestroyed()) {
      runtimeState = 'running';
      stopSuspendedBatteryDrain();
    } else {
      runtimeState = 'suspended';
    }
  }
}

async function resumeOverlay(reason = 'show') {
  if (isQuitting) return;

  if (runtimeState === 'running' && win && !win.isDestroyed()) {
    if (!win.isVisible()) {
      win.setIgnoreMouseEvents(true);
      win.showInactive();
    }
    if (
      autoHiddenReported &&
      !win.webContents.isDestroyed()
    ) {
      win.webContents.send('app:reveal');
    }
    trayHandle?.refresh();
    return;
  }

  if (runtimeState === 'resuming' && resumePromise) {
    return resumePromise;
  }
  if (runtimeState !== 'suspended' && win) return;

  runtimeState = 'resuming';
  try {
    await tickSuspendedBattery();
  } catch (error) {
    console.warn('[main] Final suspended battery tick failed:', error?.message);
  }
  stopSuspendedBatteryDrain();

  pendingResumeMode = currentMode;
  resumePromise = (async () => {
    try {
      win = await createMainWindow({ isQuitting: () => isQuitting });
      attachWindowHandlers(win);
      await createInputWindow();
      if (win && !win.isDestroyed()) {
        win.setIgnoreMouseEvents(true);
        win.showInactive();
      }
      cornerActive = reason === 'corner';
      runtimeState = 'running';
      trayHandle?.refresh();
      console.log('[main] Idle overlay resumed:', reason);
    } catch (error) {
      console.error('[main] Failed to resume overlay:', error);
      if (inputWin && !inputWin.isDestroyed()) inputWin.destroy();
      inputWin = null;
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
      inputReady = false;
      runtimeState = 'suspended';
      startSuspendedBatteryDrain();
      trayHandle?.refresh();
    }
  })();

  try {
    await resumePromise;
  } finally {
    resumePromise = null;
  }
}

function attachWindowHandlers(target) {
  target.on('show', () => {
    cornerActive = false;
    clearSuspendTimer();
    if (!target.isDestroyed()) target.setIgnoreMouseEvents(true);
    if (
      autoHiddenReported &&
      !target.webContents.isDestroyed()
    ) {
      setTimeout(() => {
        if (
          autoHiddenReported &&
          win === target &&
          !target.isDestroyed() &&
          !target.webContents.isDestroyed()
        ) {
          target.webContents.send('app:reveal');
        }
      }, 50);
    }
    trayHandle?.refresh();
  });

  target.on('hide', () => {
    inputPointerActive = false;
    cornerActive = false;
    hideInputWindow();
    if (!target.isDestroyed() && !target.webContents.isDestroyed()) {
      target.setIgnoreMouseEvents(true);
      target.webContents.send('app:flush-request');
    }
    trayHandle?.refresh();
    maybeScheduleSuspend(900);
  });

  target.on('closed', () => {
    if (win === target) win = null;
  });

  target.webContents.on('render-process-gone', (_event, details) => {
    console.error('[renderer] process gone:', details);
  });
}

async function migrateLegacyUserData() {
  if (path.resolve(USER_DATA_DIR) === path.resolve(LEGACY_USER_DATA_DIR)) return;

  try {
    const names = await fs.readdir(USER_DATA_DIR);
    if (names.some((name) => /^game-state(\.bak)?\.json$/.test(name))) return;
  } catch {
    // No state in the new location yet: migrate from the old product name.
  }

  let names;
  try {
    names = await fs.readdir(LEGACY_USER_DATA_DIR);
  } catch {
    return;
  }

  const stateFiles = names.filter((name) => /^game-state(\.bak)?\.json$/.test(name));
  if (stateFiles.length === 0) return;

  try {
    await fs.mkdir(USER_DATA_DIR, { recursive: true });
    for (const name of stateFiles) {
      await fs
        .copyFile(
          path.join(LEGACY_USER_DATA_DIR, name),
          path.join(USER_DATA_DIR, name)
        )
        .catch((error) => {
          console.warn('[main] legacy data copy failed:', name, error?.message);
        });
    }
    console.log('[main] Migrated legacy state from Cigar Time');
  } catch (error) {
    console.warn('[main] legacy data migration failed:', error?.message);
  }
}

function broadcastUpdateStatus(status) {
  for (const candidate of BrowserWindow.getAllWindows()) {
    if (candidate.isDestroyed() || candidate.webContents.isDestroyed()) continue;
    candidate.webContents.send('updater:status', status);
  }
}

async function installReadyUpdate() {
  const installerPath = await updater?.getReadyInstaller?.();
  if (!installerPath) {
    return { ok: false, error: '更新尚未下载完成。' };
  }

  await flushRenderer(1000);
  clearSuspendTimer();
  if (suspendedBatteryActive) {
    try {
      await tickSuspendedBattery();
    } catch {
      // Best effort before handing off to the installer.
    }
  }
  stopSuspendedBatteryDrain();
  isQuitting = true;

  const powershell = path.join(
    process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  const escapedPath = installerPath.replace(/'/g, "''");
  const script = `Start-Sleep -Milliseconds 1500; Start-Process -FilePath '${escapedPath}'`;

  let child;
  try {
    child = spawn(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        script
      ],
      { detached: true, windowsHide: true, stdio: 'ignore' }
    );
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
  } catch (error) {
    isQuitting = false;
    console.error('[updater] failed to spawn installer:', error);
    return { ok: false, error: '无法启动安装程序，请稍后重试。' };
  }

  setTimeout(() => {
    app.quit();
  }, 300);
  return { ok: true };
}

function localDateKey(ms = Date.now()) {
  const date = new Date(ms);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function getStatsSummary() {
  const { state } = await store.loadGameState();
  const date = localDateKey();
  const day = state.stats.days[date] ?? {
    cigarette: { lit: 0, puffs: 0, activeMs: 0 },
    vape: { puffs: 0, podPct: 0, activeMs: 0 }
  };

  return {
    date,
    today: {
      cigaretteLit: day.cigarette.lit,
      cigarettePuffs: day.cigarette.puffs,
      vapePuffs: day.vape.puffs,
      podUsedPct: day.vape.podPct,
      activeMs: day.cigarette.activeMs + day.vape.activeMs
    },
    lifetime: {
      cigaretteLit: state.stats.lifetime.cigaretteLit,
      cigarettePuffs: state.stats.lifetime.cigarettePuffs,
      vapePuffs: state.stats.lifetime.vapePuffs,
      podUsedPct: state.stats.lifetime.podUsedPct,
      activeMs: state.stats.lifetime.activeMs
    }
  };
}

async function getSettings() {
  const { state } = await store.loadGameState();
  return state.settings;
}

async function applySettings(patch) {
  if (!patch || typeof patch !== 'object') return { ok: true };

  const clean = {};
  if (typeof patch.muted === 'boolean') clean.muted = patch.muted;
  if (Number.isFinite(patch.volume)) {
    clean.volume = Math.max(0, Math.min(1, patch.volume));
  }
  if (typeof patch.showIntro === 'boolean') clean.showIntro = patch.showIntro;
  if (Number.isFinite(patch.autoHideSec)) {
    clean.autoHideSec = Math.max(0, Math.min(600, patch.autoHideSec));
  }
  if (Object.keys(clean).length === 0) return { ok: true };

  if (
    runtimeState === 'running' &&
    win &&
    !win.isDestroyed() &&
    !win.webContents.isDestroyed()
  ) {
    win.webContents.send('app:settings-update', clean);
    return { ok: true };
  }

  try {
    await persistSettingsPatch(clean);
    return { ok: true };
  } catch (error) {
    console.warn('[main] failed to persist settings:', error?.message);
    return { ok: false };
  }
}

async function setIntroDismissed(dontShow) {
  await applySettings({ showIntro: !dontShow });
  setTimeout(() => {
    void flushRenderer(900);
  }, 260);
}

async function openStatsPanel() {
  await flushRenderer(900);
  panels?.openStats();
}

async function openSettingsPanel() {
  await flushRenderer(650);
  panels?.openSettings();
}

async function maybeShowIntro() {
  try {
    const { state } = await store.loadGameState();
    if (state.settings.showIntro !== false) {
      panels?.openIntro();
    }
  } catch (error) {
    console.error('[main] intro check failed:', error);
  }
}

function sanitizeRect(box) {
  if (!box || typeof box !== 'object') return null;
  const x = Number(box.x);
  const y = Number(box.y);
  const w = Number(box.w);
  const h = Number(box.h);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  if (w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

async function createInputWindow() {
  inputWin = new BrowserWindow({
    width: 1,
    height: 1,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title: 'Cig Time Input',
    webPreferences: {
      preload: INPUT_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
      spellcheck: false
    }
  });

  inputWin.setAlwaysOnTop(true, 'floating');
  inputWin.setMenuBarVisibility(false);
  inputWin.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  inputWin.webContents.setZoomFactor(1);
  inputWin.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('cigar://app/')) event.preventDefault();
  });
  inputWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  inputWin.webContents.on('will-attach-webview', (event) => event.preventDefault());
  inputWin.on('closed', () => {
    inputWin = null;
    inputReady = false;
    inputPointerActive = false;
  });

  await inputWin.loadURL('cigar://app/windows/input.html');
  inputReady = true;
  inputWin.hide();
  updateOverlayInteractivity();
}

function updateOverlayHitboxes(payload) {
  const list = Array.isArray(payload?.hitboxes) ? payload.hitboxes.slice(0, 64) : [];
  overlayHitboxes = list.map(sanitizeRect).filter(Boolean);
  if (!app.isPackaged) {
    console.log('[overlay] hitboxes', JSON.stringify(overlayHitboxes));
  }
  updateOverlayInteractivity();
}

function hideInputWindow() {
  if (!inputWin || inputWin.isDestroyed() || !inputWin.isVisible()) return;
  inputWin.hide();
  if (
    win &&
    !win.isDestroyed() &&
    !win.webContents.isDestroyed() &&
    !inputPointerActive
  ) {
    win.webContents.send('app:input', {
      kind: 'pointerleave',
      clientX: 0,
      clientY: 0
    });
  }
}

function updateOverlayInteractivity() {
  if (runtimeState === 'suspended') {
    const cursor = screen.getCursorScreenPoint();
    const area = screen.getPrimaryDisplay().workArea;
    const inCorner = isInCorner(cursor, area);
    const moved =
      Math.hypot(
        cursor.x - suspendCursor.x,
        cursor.y - suspendCursor.y
      ) > 8;
    if (inCorner && (!cornerActive || moved)) {
      cornerActive = true;
      void resumeOverlay('corner');
    } else {
      cornerActive = inCorner;
    }
    return;
  }

  if (runtimeState !== 'running') {
    hideInputWindow();
    return;
  }

  if (
    !win ||
    win.isDestroyed() ||
    !win.isVisible() ||
    !inputWin ||
    inputWin.isDestroyed() ||
    !inputReady
  ) {
    hideInputWindow();
    return;
  }

  if (inputPointerActive) return;

  const cursor = screen.getCursorScreenPoint();
  const bounds = win.getBounds();
  const inCorner = isInCorner(cursor, bounds);

  if (
    inCorner &&
    (autoHiddenReported || !cornerActive) &&
    !win.webContents.isDestroyed()
  ) {
    win.webContents.send('app:reveal');
  }
  cornerActive = inCorner;

  let target = null;

  for (const box of overlayHitboxes) {
    const left = bounds.x + box.x - HITBOX_PADDING;
    const top = bounds.y + box.y - HITBOX_PADDING;
    if (
      cursor.x >= left &&
      cursor.x <= left + box.w + HITBOX_PADDING * 2 &&
      cursor.y >= top &&
      cursor.y <= top + box.h + HITBOX_PADDING * 2
    ) {
      target = box;
      break;
    }
  }

  if (!target) {
    hideInputWindow();
    return;
  }

  const nextBounds = {
    x: Math.round(bounds.x + target.x - HITBOX_PADDING),
    y: Math.round(bounds.y + target.y - HITBOX_PADDING),
    width: Math.max(1, Math.round(target.w + HITBOX_PADDING * 2)),
    height: Math.max(1, Math.round(target.h + HITBOX_PADDING * 2))
  };
  const current = inputWin.getBounds();
  if (
    current.x !== nextBounds.x ||
    current.y !== nextBounds.y ||
    current.width !== nextBounds.width ||
    current.height !== nextBounds.height
  ) {
    inputWin.setBounds(nextBounds, false);
  }

  if (!inputWin.isVisible()) {
    inputWin.showInactive();
    inputWin.moveTop();
  }
}

function handleInputEvent(event, payload) {
  if (
    !inputWin ||
    inputWin.isDestroyed() ||
    BrowserWindow.fromWebContents(event.sender) !== inputWin
  ) {
    return;
  }
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;

  const kind = String(payload?.kind ?? '');
  if (
    ![
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'pointerleave',
      'wheel'
    ].includes(kind)
  ) {
    return;
  }

  if (kind === 'pointerdown') inputPointerActive = true;
  if (kind === 'pointerup' || kind === 'pointercancel') {
    inputPointerActive = false;
  }

  const clientX = Number(payload?.clientX);
  const clientY = Number(payload?.clientY);
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;

  const inputBounds = inputWin.getBounds();
  const overlayBounds = win.getBounds();
  const localX = inputBounds.x - overlayBounds.x + clientX;
  const localY = inputBounds.y - overlayBounds.y + clientY;

  win.webContents.send('app:input', {
    kind,
    clientX: localX,
    clientY: localY,
    button: Number.isFinite(payload?.button) ? payload.button : 0,
    buttons: Number.isFinite(payload?.buttons) ? payload.buttons : 0,
    pointerId: Number.isFinite(payload?.pointerId) ? payload.pointerId : 1,
    deltaY: Number.isFinite(payload?.deltaY) ? payload.deltaY : 0,
    deltaMode: Number.isFinite(payload?.deltaMode) ? payload.deltaMode : 0
  });

  if (kind === 'pointerup' || kind === 'pointercancel') {
    setTimeout(updateOverlayInteractivity, 0);
  }
}

async function toggleWindow() {
  if (isQuitting) return;
  if (runtimeState !== 'running' || !win || win.isDestroyed()) {
    await resumeOverlay('tray');
    return;
  }
  if (win.isVisible()) {
    win.hide();
  } else {
    win.setIgnoreMouseEvents(true);
    win.showInactive();
  }
  trayHandle?.refresh();
}

async function revealHiddenObjects() {
  if (isQuitting) return;
  if (runtimeState !== 'running' || !win || win.isDestroyed()) {
    await resumeOverlay('tray-reveal');
    return;
  }
  if (!win.isVisible()) {
    win.setIgnoreMouseEvents(true);
    win.showInactive();
  }
  if (!win.webContents.isDestroyed()) {
    win.webContents.send('app:reveal');
  }
  trayHandle?.refresh();
}

async function switchMode(mode) {
  if (isQuitting) return;
  if (mode !== 'cigarette' && mode !== 'vape') return;

  currentMode = mode;
  trayHandle?.refresh();

  if (runtimeState !== 'running' || !win || win.isDestroyed()) {
    await persistLastMode(mode);
    await resumeOverlay('mode');
    return;
  }

  if (!win.isVisible()) {
    win.setIgnoreMouseEvents(true);
    win.showInactive();
  }
  win.webContents.send('app:switch-mode', mode);
  trayHandle?.refresh();
}

function flushRenderer(timeoutMs = 1000) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (pendingFlush === finish) pendingFlush = null;
      resolve();
    };

    timer = setTimeout(finish, timeoutMs);
    pendingFlush = finish;
    win.webContents.send('app:flush-request');
  });
}

async function requestQuit() {
  if (isQuitting) return;
  isQuitting = true;
  clearSuspendTimer();

  if (suspendedBatteryActive) {
    try {
      await tickSuspendedBattery();
    } catch (error) {
      console.warn('[main] Final suspended battery tick failed:', error?.message);
    }
  }
  stopSuspendedBatteryDrain();

  try {
    await flushRenderer(1000);
  } catch (error) {
    console.error('[main] Flush before quit failed:', error);
  }

  app.quit();
}
