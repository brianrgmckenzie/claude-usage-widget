const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  onUsage: (fn) => ipcRenderer.on('usage', (_, p) => fn(p)),
  onMetrics: (fn) => ipcRenderer.on('metrics', (_, p) => fn(p)),
  onPomo: (fn) => ipcRenderer.on('pomo', (_, p) => fn(p)),
  pomo: (a, b) => ipcRenderer.send('pomo-do', a, b),
  onMove: (fn) => ipcRenderer.on('move', (_, p) => fn(p)),
  move: (a) => ipcRenderer.send('move-do', a),
  refresh: () => ipcRenderer.send('refresh'),
  setConfig: (p) => ipcRenderer.send('set-config', p),
  height: (h) => ipcRenderer.send('height', h),
  menu: () => ipcRenderer.send('menu'),
});
