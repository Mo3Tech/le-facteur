import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopBridge } from '../shared/types.ts'

const listen = (channel: string, run: (data: string) => void) => {
  const handler = (_event: unknown, data: string) => run(data)
  ipcRenderer.on(channel, handler)
  return () => { ipcRenderer.off(channel, handler) }
}

const bridge: DesktopBridge = {
  setTheme: (theme) => ipcRenderer.send('theme', theme),
  terminal: {
    start: (cols, rows) => ipcRenderer.invoke('terminal:start', cols, rows),
    input: (data) => { void ipcRenderer.invoke('terminal:input', data) },
    resize: (cols, rows) => { void ipcRenderer.invoke('terminal:resize', cols, rows) },
    onData: (run) => listen('terminal:data', run),
    onExit: (run) => listen('terminal:exit', () => run()),
  },
}
contextBridge.exposeInMainWorld('facteur', bridge)
