'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = (name) => async (...args) => {
  const r = await ipcRenderer.invoke(name, ...args);
  if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code });
  return r.value;
};
contextBridge.exposeInMainWorld('api', {
  init: call('init'), settings: call('settings'), themeSource: call('theme-source'),
  open: call('open'), list: call('list'), walk: call('walk'), resolve: call('resolve'),
  newWindow: call('new-window'), external: call('external'), reveal: call('reveal'), copy: call('copy'),
  recent: call('recent'), dialog: call('dialog'), download: call('download'), pdf: call('pdf'), print: call('print'),
  pathOf: (file) => webUtils.getPathForFile(file),
  onCmd: (fn) => ipcRenderer.on('cmd', (_e, name) => fn(name)),
  onSettings: (fn) => ipcRenderer.on('settings', (_e, s, locale) => fn(s, locale)),
  onChanged: (fn) => ipcRenderer.on('changed', (_e, p) => fn(p)),
});
