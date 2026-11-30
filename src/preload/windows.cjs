const { contextBridge, ipcRenderer } = require('electron');

const api = {
  closeWindow: () => ipcRenderer.send('windows:close'),
  getStats: () => ipcRenderer.invoke('windows:stats'),
  getSettings: () => ipcRenderer.invoke('windows:settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('windows:settings:set', patch),
  setIntroDismissed: (dontShow) =>
    ipcRenderer.invoke('windows:intro', Boolean(dontShow)),
  getUpdateStatus: () => ipcRenderer.invoke('updater:status'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  onUpdateStatus: (callback) => {
    const listener = (_event, status) => {
      try {
        callback(status);
      } catch (error) {
        console.error('[windows] update status callback failed:', error);
      }
    };
    ipcRenderer.on('updater:status', listener);
  }
};

contextBridge.exposeInMainWorld('cigarWindows', Object.freeze(api));
