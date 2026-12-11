import { contextBridge, ipcRenderer } from 'electron'
import { DESKTOP_CHANNELS, MENU_ACTION_CHANNEL } from '@mumo/mumo/desktopApi'
import type { DesktopAPI } from '@mumo/mumo/desktopApi'

// The bridge is built from the channel table: one forwarding function per
// request. What each takes and returns is DesktopAPI's business — the main
// process's handlers are typed against the same interface (see `handle` in
// main/index.ts), so the two ends cannot drift apart.
const requests = Object.fromEntries(Object.entries(DESKTOP_CHANNELS).map(([method, channel]) =>
  [method, (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)])) as Omit<DesktopAPI, 'onMenuAction'>

const api: DesktopAPI = {
  ...requests,
  onMenuAction: (callback) => {
    ipcRenderer.on(MENU_ACTION_CHANNEL, (_, action: string) => { callback(action) })
  },
}

contextBridge.exposeInMainWorld('electronAPI', api)
