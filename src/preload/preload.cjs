const { contextBridge, ipcRenderer } = require('electron');

const api = {
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (snapshot) => ipcRenderer.invoke('state:save', snapshot),
  getMeta: () => ipcRenderer.invoke('app:meta'),
  setHitboxes: (hitboxes, forceInteractive = false) => {
    ipcRenderer.send('overlay:hitboxes', { hitboxes, forceInteractive });
  },
  hideWindow: () => ipcRenderer.send('window:hide'),
  requestQuit: () => ipcRenderer.send('app:quit-request'),
  onSwitchMode: (callback) => {
    const listener = (_event, mode) => {
      try {
        callback(mode);
      } catch (error) {
        console.error('[preload] Switch mode callback failed:', error);
      }
    };
    ipcRenderer.on('app:switch-mode', listener);
    return () => ipcRenderer.removeListener('app:switch-mode', listener);
  },
  onSettingsUpdate: (callback) => {
    const listener = (_event, patch) => {
      try {
        callback(patch);
      } catch (error) {
        console.error('[preload] Settings callback failed:', error);
      }
    };
    ipcRenderer.on('app:settings-update', listener);
    return () => ipcRenderer.removeListener('app:settings-update', listener);
  },
  onInput: (callback) => {
    const listener = (_event, payload) => {
      try {
        callback(payload);
      } catch (error) {
        console.error('[preload] Input callback failed:', error);
      }
    };
    ipcRenderer.on('app:input', listener);
    return () => ipcRenderer.removeListener('app:input', listener);
  },
  onReveal: (callback) => {
    const listener = () => {
      try {
        callback();
      } catch (error) {
        console.error('[preload] Reveal callback failed:', error);
      }
    };
    ipcRenderer.on('app:reveal', listener);
    return () => ipcRenderer.removeListener('app:reveal', listener);
  },
  reportMode: (mode) => ipcRenderer.send('app:mode', mode),
  reportAutoHidden: (hidden) =>
    ipcRenderer.send('app:auto-hidden', Boolean(hidden)),
  reportSuspendable: (suspendable) =>
    ipcRenderer.send('app:suspendable', Boolean(suspendable)),
  getEphemeralState: () => ipcRenderer.invoke('app:ephemeral'),
  reportVapePosition: (rect) =>
    ipcRenderer.send('app:vape-position', rect),
  onFlushRequest: (callback) => {
    const listener = () => {
      try {
        callback();
      } catch (error) {
        console.error('[preload] Flush callback failed:', error);
      }
    };
    ipcRenderer.on('app:flush-request', listener);
    return () => ipcRenderer.removeListener('app:flush-request', listener);
  },
  flushComplete: () => ipcRenderer.send('app:flush-complete')
};

contextBridge.exposeInMainWorld('cigarAPI', Object.freeze(api));
