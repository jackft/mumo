// Small helpers for the page itself, shared by features.

/** The `<style>` element with this id, made on first use. Features write
 *  generated CSS (hover and slot highlights) into their own. */
export function getOrCreateStyle(id: string): HTMLStyleElement {
  const existing = document.getElementById(id) as HTMLStyleElement | null
  if (existing) return existing
  const el = document.createElement('style')
  el.id = id
  document.head.appendChild(el)
  return el
}

/** Bring a mark-anchored annotation (textlet) into view in the transcript —
 *  from e.g. clicking its row in the Textlets panel — and briefly flash it. */
export function scrollToMark(markId: string): void {
  const el = document.querySelector(`.ann-span[data-ann-id="${CSS.escape(markId)}"]`)
  if (!(el instanceof HTMLElement)) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.add('mark-flash')
  setTimeout(() => { el.classList.remove('mark-flash') }, 1200)
}

/** A media time as `hh:mm:ss.mmm`. */
export function formatTimecodeFull(t: number): string {
  const s = Math.max(0, t)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  const ms = Math.floor((s % 1) * 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

/** Follow a drag that starts on a resize handle: `onMove` runs for each
 *  pointer move until the button is released. Nothing on the page gets
 *  selected meanwhile — the press does not start a text selection, and the
 *  page is unselectable for as long as the drag lasts. */
export function trackHandleDrag(e: PointerEvent, onMove: (ev: PointerEvent) => void): void {
  const el = e.currentTarget as HTMLElement
  e.preventDefault()
  el.setPointerCapture(e.pointerId)
  const root = document.documentElement
  const userSelect = root.style.userSelect
  root.style.userSelect = 'none'
  function end() {
    root.style.userSelect = userSelect
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerup', end)
    el.removeEventListener('pointercancel', end)
  }
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)
}
