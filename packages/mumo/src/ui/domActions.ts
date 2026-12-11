// Svelte actions shared by the app's popup menus.

/** Keep a popup that is positioned by `style.left` / `style.top` inside the
 *  window: where it would run off an edge it is moved back in, 8px clear. */
export function clampToViewport(node: HTMLElement): void {
  const rect = node.getBoundingClientRect()
  const x = Math.max(8, Math.min(parseFloat(node.style.left), window.innerWidth  - rect.width  - 8))
  const y = Math.max(8, Math.min(parseFloat(node.style.top),  window.innerHeight - rect.height - 8))
  node.style.left = `${x}px`
  node.style.top  = `${y}px`
}
