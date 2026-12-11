interface RepresentationView {
  redrawRepresentations(): void
  setRepresentationVisible(visible: boolean): void
}

const _registry = new Set<RepresentationView>()
// Unlike glosses (default hidden, opt in), representations default to
// VISIBLE — this is the existing, already-shipped behavior; the toggle is
// an escape hatch to hide them, not an opt-in to show them.
let _visible = true

export function registerRepresentationView(view: RepresentationView): void {
  _registry.add(view)
  view.setRepresentationVisible(_visible)
}

export function unregisterRepresentationView(view: RepresentationView): void {
  _registry.delete(view)
}

/**
 * Redraw every live mention overlay. Nodeviews read mentions through the
 * host's resolveMention callback but don't observe it, so the host must
 * call this when that data changes out-of-band — a relation added/removed,
 * an entity renamed, a document loaded.
 */
export function redrawAllRepresentations(): void {
  for (const view of _registry) view.redrawRepresentations()
}

/** Hide/show entity mention badges everywhere — a global escape hatch, same
 *  idiom as gloss's show/hide, for when they're crowding the transcript and
 *  you just want to read. Content and edits underneath are untouched; this
 *  is display-only. */
export function setRepresentationsVisible(visible: boolean): void {
  _visible = visible
  for (const view of _registry) view.setRepresentationVisible(visible)
}

export function isRepresentationsVisible(): boolean {
  return _visible
}
