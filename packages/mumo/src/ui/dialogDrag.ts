// Dragging dialogs by their title bars.

/** Make modal dialogs draggable by their title/header bar, for as long as
 *  the returned function has not been called. One delegated handler covers
 *  every registered dialog type via a (handle → panel) selector pair. Since
 *  the dialogs are conditionally rendered, each reopen remounts a fresh
 *  element with no inline styles, so the position resets on its own. */
export function installDialogDrag(): () => void {
  // handle = the grabbable title bar; panel = the element that actually moves.
  const DRAG_TARGETS: { handle: string; panel: string }[] = [
    { handle: '.dlg-header, .dlg > h3', panel: '.dlg' },        // standard .dlg dialogs
    { handle: '.lmd-header',            panel: '.lmd-panel' },  // linked-media dialog
  ]
  function onDlgMouseDown(e: MouseEvent) {
    if (e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (!target) return
    // Grab only the title bar; ignore interactive controls living in the header.
    if (target.closest('button, input, select, textarea, a')) return
    let panel: HTMLElement | null = null
    for (const { handle, panel: panelSel } of DRAG_TARGETS) {
      if (target.closest(handle)) { panel = target.closest<HTMLElement>(panelSel); break }
    }
    if (!panel) return
    const moved = panel
    e.preventDefault()
    const rect = moved.getBoundingClientRect()
    const startX = e.clientX, startY = e.clientY
    const origX = rect.left, origY = rect.top
    moved.style.left = `${origX}px`
    moved.style.top = `${origY}px`
    moved.style.transform = 'none'
    moved.style.margin = '0'
    const onMove = (ev: MouseEvent) => {
      moved.style.left = `${origX + (ev.clientX - startX)}px`
      moved.style.top = `${origY + (ev.clientY - startY)}px`
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // Recover from a "zombie" drag. The dialog-move drag above, and Tabulator's own
  // column-resize (packages/*/tabulator-tables — bound to document.body's mouseup),
  // both only end on a real `mouseup`. If the button is released outside the browser
  // viewport — easy to do dragging a wide table column or a dialog near the window
  // edge — no mouseup ever reaches the page, and the drag keeps tracking the cursor
  // forever until the user clicks again. Treat the pointer leaving the viewport, or
  // the window losing focus, as an implicit release: dispatch a synthetic mouseup on
  // document.body, which bubbles to both document (Tabulator's listener) and window
  // (the dialog-move listener above) exactly like a real one would.
  function forceDragEnd(e: Event) {
    const point = e instanceof MouseEvent ? { clientX: e.clientX, clientY: e.clientY } : {}
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, ...point }))
  }

  document.addEventListener('mousedown', onDlgMouseDown)
  // mouseleave (not mouseout+relatedTarget, which also fires crossing native
  // scrollbars — this dialog's table has one) only fires on a true exit of the
  // element it's bound to; binding it directly to <html> is the standard,
  // false-positive-resistant way to detect "the pointer left the page."
  document.documentElement.addEventListener('mouseleave', forceDragEnd)
  window.addEventListener('blur', forceDragEnd)
  return () => {
    document.removeEventListener('mousedown', onDlgMouseDown)
    document.documentElement.removeEventListener('mouseleave', forceDragEnd)
    window.removeEventListener('blur', forceDragEnd)
  }
}
