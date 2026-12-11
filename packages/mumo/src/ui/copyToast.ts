/** A brief "Copied!" above the element whose text was just copied. (Styled
 *  by `.tl-copied-toast` in the theme; it removes itself when its animation
 *  ends.) */
export function showCopied(anchor: HTMLElement): void {
  window.getSelection()?.removeAllRanges()
  const r = anchor.getBoundingClientRect()
  const el = document.createElement('span')
  el.textContent = 'Copied!'
  el.className = 'tl-copied-toast'
  el.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top}px`
  document.body.appendChild(el)
  el.addEventListener('animationend', () => { el.remove() })
}
