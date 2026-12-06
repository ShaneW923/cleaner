const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cleaner', {
  startScan: () => ipcRenderer.invoke('scan:start'),
  cancelScan: () => ipcRenderer.invoke('scan:cancel'),
  clean: (keys) => ipcRenderer.invoke('clean', keys),
  reveal: (p) => ipcRenderer.invoke('reveal', p),
  diskSpace: () => ipcRenderer.invoke('disk'),
  listApps: () => ipcRenderer.invoke('apps:list'),
  runningApps: () => ipcRenderer.invoke('apps:running'),
  uninstall: (picks) => ipcRenderer.invoke('apps:uninstall', picks),
  listLeftovers: () => ipcRenderer.invoke('leftovers:list'),
  trashLeftovers: (picks) => ipcRenderer.invoke('leftovers:trash', picks),
  loadProtected: () => ipcRenderer.invoke('protect:load'),
  saveProtected: (ids) => ipcRenderer.invoke('protect:save', ids),
  onItem: (fn) => ipcRenderer.on('scan:item', (_e, item) => fn(item)),
  onProgress: (fn) => ipcRenderer.on('scan:progress', (_e, p) => fn(p)),
});
