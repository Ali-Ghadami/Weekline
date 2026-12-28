import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../shared/model'
const api: Bridge = {
  snapshot: (anchor) => ipcRenderer.invoke('snapshot', anchor),
  execute: (command) => ipcRenderer.invoke('execute', command),
  shell: (action) => ipcRenderer.invoke('shell', action),
  subscribe: (callback) => {
    const notify = () => callback()
    ipcRenderer.on('changed', notify)
    return () => ipcRenderer.removeListener('changed', notify)
  },
}
contextBridge.exposeInMainWorld('weekline', api)
