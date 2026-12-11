import { mount } from 'svelte'
import App from '@mumo/mumo/App.svelte'
import { ElectronPlatformIO } from './electron-platform.js'
import '@mumo/mumo/css/cmu-serif.css'

window.electronAPI.onMenuAction(action => {
  document.dispatchEvent(new CustomEvent('mumo:menu-action', { detail: action }))
})

// Where the traffic lights end on macOS, for the menu bar to start after.
// Only a fallback: the window's titlebar-area-x CSS variable is used when
// it is there (and is 0 in full screen, when the buttons are hidden).
if (/Mac/.test(navigator.platform)) document.documentElement.style.setProperty('--window-controls-left', '78px')

mount(App, {
  target: document.getElementById('app')!,
  props: { platform: new ElectronPlatformIO() },
})
