// preload.js – sichere Brücke zwischen Oberfläche (renderer) und main.js
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadConfig: () => ipcRenderer.invoke('config:load'),
  saveConfig: (config) => ipcRenderer.invoke('config:save', config),

  pickSounds: () => ipcRenderer.invoke('sounds:pick'),
  importSounds: (paths) => ipcRenderer.invoke('sounds:import', paths),
  readSound: (fileName) => ipcRenderer.invoke('sounds:read', fileName),
  deleteSound: (fileName) => ipcRenderer.invoke('sounds:delete', fileName),
  saveSoundData: (data, ext) => ipcRenderer.invoke('sounds:saveData', data, ext),
  fetchAudio: (url) => ipcRenderer.invoke('url:fetch', url),
  runWithGesture: (action) => ipcRenderer.invoke('gesture:run', action),
  pathForFile: (file) => webUtils.getPathForFile(file),

  appVersion: () => ipcRenderer.invoke('app:version'),
  openVbCable: () => ipcRenderer.invoke('open:vbcable'),

  exportPack: (pads) => ipcRenderer.invoke('pack:export', pads),
  pickPack: () => ipcRenderer.invoke('pack:pick'),
  importPack: (packPath, existingFiles) => ipcRenderer.invoke('pack:import', packPath, existingFiles),
  pendingPacks: () => ipcRenderer.invoke('pack:pending'),
  onPackOpen: (callback) => ipcRenderer.on('pack:open', (_e, p) => callback(p)),

  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateProgress: (callback) => ipcRenderer.on('update:progress', (_e, pct) => callback(pct)),

  setHotkeys: (accelerators) => ipcRenderer.invoke('hotkeys:set', accelerators),
  onHotkey: (callback) => ipcRenderer.on('hotkey', (_e, acc) => callback(acc))
});
