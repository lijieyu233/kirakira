'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('browserMenu', {
  onOpen(cb) {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('browser-menu:open', handler);
    return () => ipcRenderer.removeListener('browser-menu:open', handler);
  },
  onClose(cb) {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, token) => cb(token);
    ipcRenderer.on('browser-menu:close', handler);
    return () => ipcRenderer.removeListener('browser-menu:close', handler);
  },
  pick(token, id) {
    return ipcRenderer.invoke('browser-menu:pick', token, id);
  },
  togglePin(token, id) {
    return ipcRenderer.invoke('browser-menu:toggle-pin', token, id);
  },
  dismiss(token, click) {
    return ipcRenderer.invoke('browser-menu:dismiss', token, click);
  },
});
