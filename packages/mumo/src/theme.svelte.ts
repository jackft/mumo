// Light or dark: the user's choice (or the system's, on 'auto'), applied to
// the page and resolved for what is drawn on canvas, which CSS cannot reach.

export type Theme = 'auto' | 'light' | 'dark'

export function createTheme() {
  function _getStoredTheme(): Theme {
    const t = localStorage.getItem('mumolia:theme')
    return t === 'light' || t === 'dark' ? t : 'auto'
  }
  let choice = $state<Theme>(_getStoredTheme())
  $effect(() => {
    if (choice === 'auto') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = choice
  })

  // Resolved light/dark (follows OS when theme === 'auto') for canvas-rendered colors
  // (the timeline) that can't be reached by CSS custom properties.
  let systemPrefersDark = $state(typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  $effect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = (e: MediaQueryListEvent) => { systemPrefersDark = e.matches }
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  })
  const resolved = $derived<'light' | 'dark'>(choice === 'auto' ? (systemPrefersDark ? 'dark' : 'light') : choice)

  return {
    get choice() { return choice },
    set choice(value) { choice = value },
    get resolved() { return resolved },
  }
}
