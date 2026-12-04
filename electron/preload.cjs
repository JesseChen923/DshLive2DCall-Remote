const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('callHost', {
  hostRecord: () => ipcRenderer.invoke('app:host-record'),
  window: (action) => ipcRenderer.invoke('app:window', action),
  toggleFullscreen: () => ipcRenderer.invoke('app:window', 'toggle-fullscreen'),
  onCursor: (cb) => {
    const handler = (_e, data) => {
      try {
        cb(data)
      } catch {}
    }
    ipcRenderer.on('cursor', handler)
    return () => ipcRenderer.removeListener('cursor', handler)
  },
  hostTokens: () => ipcRenderer.invoke('app:host-tokens'),
  config: () => ipcRenderer.invoke('app:config'),
  remoteLoad: () => ipcRenderer.invoke('remote:load'),
  remoteSave: (data) => ipcRenderer.invoke('remote:save', data),
  remoteClear: () => ipcRenderer.invoke('remote:clear'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
})
