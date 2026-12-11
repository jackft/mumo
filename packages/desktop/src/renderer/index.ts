import { mount } from 'svelte'
import App from '@mumo/mumo/App.svelte'
import { ElectronPlatformIO } from './electron-platform.js'
import '@mumo/mumo/css/cmu-serif.css'

window.electronAPI.onMenuAction(action => {
  document.dispatchEvent(new CustomEvent('mumo:menu-action', { detail: action }))
})

// macOS draws the window's close/minimise/zoom buttons over the top-left of
// the page (titleBarStyle: 'hiddenInset'), so the title bars start to their
// right. In full screen the buttons are gone and so is the inset: the window
// then covers the whole screen, which is how full screen is recognised here.
if (/Mac/.test(navigator.platform)) {
  const TRAFFIC_LIGHTS_WIDTH = '78px'
  const setInset = () => {
    const fullScreen = window.innerHeight >= window.screen.height
    document.documentElement.style.setProperty('--titlebar-inset-left', fullScreen ? '0px' : TRAFFIC_LIGHTS_WIDTH)
  }
  setInset()
  window.addEventListener('resize', setInset)
}

mount(App, {
  target: document.getElementById('app')!,
  props: { platform: new ElectronPlatformIO() },
})
