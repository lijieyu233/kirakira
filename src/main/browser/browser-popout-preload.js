// src/main/browser/browser-popout-preload.js —— 独立网页小窗顶部控制栏预加载脚本
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bwPopoutApi', {
  nav: (cmd) => ipcRenderer.invoke('browser:popout-nav', cmd),
  copyUrl: () => ipcRenderer.invoke('browser:popout-copy-url'),
  togglePin: (pinned) => ipcRenderer.invoke('browser:popout-toggle-pin', pinned),
  returnMain: () => ipcRenderer.invoke('browser:popout-return-main'),
  close: () => ipcRenderer.invoke('browser:popout-self-close'),
  getState: () => ipcRenderer.invoke('browser:popout-get-state'),
  onState: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const fn = (_e, st) => cb(st);
    ipcRenderer.on('browser:popout-state', fn);
    return () => ipcRenderer.removeListener('browser:popout-state', fn);
  },
});
