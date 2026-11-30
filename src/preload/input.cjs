const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'cigarInput',
  Object.freeze({
    send: (payload) => ipcRenderer.send('input:event', payload)
  })
);
