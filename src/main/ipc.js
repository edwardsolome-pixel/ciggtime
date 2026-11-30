import { app, BrowserWindow, ipcMain } from 'electron';

const MAX_STATE_BYTES = 256 * 1024;

function senderUrl(event) {
  try {
    return event.senderFrame?.url || event.sender.getURL() || '';
  } catch {
    return '';
  }
}

function isTrustedSender(event) {
  return senderUrl(event).startsWith('cigar://app/');
}

export function registerIpc({
  getWindow,
  store,
  requestQuit,
  onFlushComplete,
  isDevMode,
  updateOverlayHitboxes,
  onModeChange,
  getStatsSummary,
  getSettings,
  applySettings,
  setIntroDismissed,
  getUpdateStatus,
  checkForUpdates,
  installUpdate,
  onAutoHiddenChange,
  onSuspendableChange,
  getEphemeralState,
  onVapePosition,
  onInputEvent
}) {
  ipcMain.handle('state:load', async (event) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    return store.loadGameState();
  });

  ipcMain.handle('state:save', async (event, snapshot) => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: 'Untrusted sender' };
    }

    try {
      const serialized = JSON.stringify(snapshot);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_STATE_BYTES) {
        return { ok: false, error: 'State payload is too large' };
      }
      const savedAt = await store.saveGameState(snapshot);
      return { ok: true, savedAt };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('app:meta', (event) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    return {
      version: app.getVersion(),
      devMode: Boolean(isDevMode),
      platform: process.platform
    };
  });

  ipcMain.on('overlay:hitboxes', (event, payload) => {
    if (!isTrustedSender(event)) return;
    if (typeof updateOverlayHitboxes === 'function') {
      updateOverlayHitboxes(payload);
    }
  });

  ipcMain.on('window:hide', (event) => {
    if (!isTrustedSender(event)) return;
    const win = getWindow();
    if (win && !win.isDestroyed()) win.hide();
  });

  ipcMain.on('app:quit-request', (event) => {
    if (!isTrustedSender(event)) return;
    void requestQuit();
  });

  ipcMain.on('app:flush-complete', (event) => {
    if (!isTrustedSender(event)) return;
    if (typeof onFlushComplete === 'function') onFlushComplete();
  });

  ipcMain.on('app:mode', (event, mode) => {
    if (!isTrustedSender(event)) return;
    if (mode !== 'cigarette' && mode !== 'vape') return;
    if (typeof onModeChange === 'function') onModeChange(mode);
  });

  ipcMain.on('app:auto-hidden', (event, hidden) => {
    if (!isTrustedSender(event)) return;
    if (typeof onAutoHiddenChange === 'function') {
      onAutoHiddenChange(Boolean(hidden));
    }
  });

  ipcMain.on('app:suspendable', (event, suspendable) => {
    if (!isTrustedSender(event)) return;
    if (typeof onSuspendableChange === 'function') {
      onSuspendableChange(Boolean(suspendable));
    }
  });

  ipcMain.handle('app:ephemeral', async (event) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    if (typeof getEphemeralState !== 'function') return null;
    return getEphemeralState();
  });

  ipcMain.on('app:vape-position', (event, rect) => {
    if (!isTrustedSender(event)) return;
    if (typeof onVapePosition === 'function') onVapePosition(rect);
  });

  ipcMain.on('windows:close', (event) => {
    if (!isTrustedSender(event)) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
  });

  ipcMain.handle('windows:stats', async (event) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    if (typeof getStatsSummary !== 'function') return null;
    return getStatsSummary();
  });

  ipcMain.handle('windows:settings:get', async (event) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    if (typeof getSettings !== 'function') return null;
    return getSettings();
  });

  ipcMain.handle('windows:settings:set', async (event, patch) => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: 'Untrusted sender' };
    }
    if (typeof applySettings !== 'function') {
      return { ok: false, error: 'Settings unavailable' };
    }
    try {
      const clean = {};
      if (patch && typeof patch.muted === 'boolean') clean.muted = patch.muted;
      if (patch && Number.isFinite(patch.volume)) {
        clean.volume = Math.max(0, Math.min(1, patch.volume));
      }
      if (patch && typeof patch.showIntro === 'boolean') {
        clean.showIntro = patch.showIntro;
      }
      if (patch && Number.isFinite(patch.autoHideSec)) {
        clean.autoHideSec = Math.max(0, Math.min(600, patch.autoHideSec));
      }
      await applySettings(clean);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });

  ipcMain.handle('updater:status', async (event) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    if (typeof getUpdateStatus !== 'function') return null;
    return getUpdateStatus();
  });

  ipcMain.handle('updater:check', async (event) => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: 'Untrusted sender' };
    }
    if (typeof checkForUpdates !== 'function') {
      return { ok: false, error: '更新检查不可用' };
    }
    return checkForUpdates();
  });

  ipcMain.handle('updater:install', async (event) => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: 'Untrusted sender' };
    }
    if (typeof installUpdate !== 'function') {
      return { ok: false, error: '更新安装不可用' };
    }
    return installUpdate();
  });

  ipcMain.handle('windows:intro', async (event, dontShow) => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: 'Untrusted sender' };
    }
    if (typeof setIntroDismissed !== 'function') {
      return { ok: false, error: 'Intro unavailable' };
    }
    try {
      await setIntroDismissed(Boolean(dontShow));
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });

  ipcMain.on('input:event', (event, payload) => {
    if (!isTrustedSender(event)) return;
    if (typeof onInputEvent === 'function') onInputEvent(event, payload);
  });
}
