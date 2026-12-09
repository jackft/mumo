// The menu on a right-clicked timeline bar: move an utterance to another
// participant, divide or split an annotation, unset its time, make it
// instant, or edit the arguments of the event it records.

import { timeAnchor, updateChildAnnotations } from './docOps.js'
import { USER_ORIGIN } from '@mumo/core'
import type { CommitEntry } from '@mumo/timeline'
import type { createEntityTools } from './entityTools.svelte.js'
import type { Session } from './session.svelte.js'

export interface BarContextMenu {
  open: boolean
  x: number
  y: number
  barId: string
  timeAtClick: number
  constraint: string | null
  isEdgeBar: boolean  // true if this bar is first or last in its time_subdivision group
  splitTime: number | null  // playhead time if within bar range, else null
  uttParticipant: string | null  // non-null when this is an utterance bar
  canMakeInstant: boolean  // a timed tier annotation that still has a duration
}

export interface BarMenuDeps {
  /** Rebuild the timeline's lanes and bars now. */
  readonly pushTimelineData: () => void
  /** Apply moved or resized bars to the document. */
  readonly handleCommitBars: (updates: CommitEntry[]) => void
  readonly entityTools: ReturnType<typeof createEntityTools>
}

export function createBarMenu(session: Session, app: BarMenuDeps) {
  const { store, tokenStore } = session
  const { entityTools } = app

  // Split a store annotation, creating a new sibling after it.
  // For timed annotations: resize original to [start, splitTime], new sibling gets [splitTime, end].
  // For symbolic_subdivision (no stored time): just insert a new empty-anchor sibling; display
  // times redistribute automatically via docToTimeline.
  function splitAnnotation(barId: string, splitTime: number): void {
    const ann = store.getAnnotation(barId)
    if (!ann) return
    const annTierDef = session.tiers.find(t => t.id === (ann.features.tierId as string | undefined))
    if (!annTierDef?.parentTierId && !(ann.features.tokenNodeId as string | undefined)) return
    const ta = ann.anchors.find(a => a.type === 'time')
    if (!ta || ta.type !== 'time') {
      // symbolic_subdivision: insert a new empty-anchor sibling after this one
      store.addAnnotation(ann.type ?? '', [], { ...ann.features as Record<string, unknown> }, undefined, barId)
      app.pushTimelineData()
      return
    }
    const { start, end } = ta
    if (splitTime <= start + 0.001 || splitTime >= end - 0.001) return
    store.transact(() => {
      store.updateAnnotation(barId, {
        anchors: ann.anchors.map(a => a.type === 'time' ? timeAnchor(start, splitTime) : a),
      }, USER_ORIGIN, true)
      updateChildAnnotations(barId, start, splitTime, start, end, store)
      store.addAnnotation(ann.type ?? '', [timeAnchor(splitTime, end)], {
        ...ann.features as Record<string, unknown>,
      }, undefined, barId)
    })
    app.pushTimelineData()
  }
  let menu = $state<BarContextMenu>({ open: false, x: 0, y: 0, barId: '', timeAtClick: 0, constraint: null, isEdgeBar: false, splitTime: null, uttParticipant: null, canMakeInstant: false })
  function close() { menu = { ...menu, open: false } }

  function openAt(barId: string, timeAtClick: number, clientX: number, clientY: number) {
    const bar = session.timelineData.bars.find(b => b.nodeId === barId)
    if (!bar) return
    const constraint = bar.constraint ?? null

    // For time_subdivision word tokens: determine if this bar is first/last in its subdivision group
    let isEdgeBar = false
    if (constraint === 'time_subdivision' && bar.parentNodeId) {
      const siblings = session.timelineData.bars
        .filter(b => b.parentNodeId === bar.parentNodeId && b.constraint === 'time_subdivision')
        .sort((a, b) => a.start - b.start)
      const idx = siblings.findIndex(b => b.nodeId === barId)
      isEdgeBar = idx === 0 || idx === siblings.length - 1
    }

    // Show "Split at playhead" for child-tier store annotations only (not top-level).
    // Use bar display times so symbolic_subdivision (no stored time anchor) also works.
    const ann = store.getAnnotation(barId)
    const tierDef = ann ? session.tiers.find(t => t.id === ann.features.tierId) : undefined
    const isTopLevel = !tierDef?.parentTierId
    const splitTime = (!isTopLevel && ann && session.playhead > bar.start + 0.001 && session.playhead < bar.end - 0.001)
      ? session.playhead : null

    const uttParticipant = bar.type === 'utterance' ? (session.timelineData.lanes.find(l => l.id === bar.laneId)?.participant ?? null) : null

    const canMakeInstant = bar.type === 'annotation' && !bar.locked && !bar.suggestionKind && constraint === null
      && bar.end > bar.start && !!ann?.anchors.some(anchor => anchor.type === 'time')
      && !session.timelineData.bars.some(other => other.parentNodeId === bar.nodeId)

    menu = { open: true, x: clientX, y: clientY, barId, timeAtClick, constraint, isEdgeBar, splitTime, uttParticipant, canMakeInstant }
  }

  function moveToParticipant(target: string) {
    const { barId } = menu
    close()
    session.editor?.applyParticipantChange(barId, target)
  }

  function divideHere() {
    const { barId } = menu
    close()
    const ann = store.getAnnotation(barId)
    if (!ann) return
    const features = { ...ann.features }
    store.addAnnotation('', [], features as Record<string, unknown>, undefined, barId)
    app.pushTimelineData()
  }

  function unsetTime() {
    const { barId } = menu
    close()
    const tok = tokenStore.getToken(barId)
    if (tok) {
      store.removeTokenTime(barId)
      app.pushTimelineData()
    }
  }

  /** Collapse a ranged annotation to an instant at its start — through the
   *  same commit path as a timeline drag, so undo and Track changes apply. */
  function makeInstant() {
    const { barId } = menu
    close()
    const bar = session.timelineData.bars.find(b => b.nodeId === barId)
    if (!bar) return
    app.handleCommitBars([{ nodeId: barId, start: bar.start, end: bar.start, origStart: bar.start, origEnd: bar.end }])
  }

  function splitAtPlayhead() {
    const { barId, splitTime } = menu
    close()
    if (splitTime !== null) splitAnnotation(barId, splitTime)
  }

  /** Open the multi-slot event-arguments editor for this annotation — the
   *  editor-native way to attach symbol-table meaning (one or several
   *  entities) to an ordinary tier annotation. */
  function editEventArgs() {
    const { barId } = menu
    close()
    if (!store.getAnnotation(barId)) return
    entityTools.openEventArgs(barId)
  }

  return {
    splitAnnotation,
    get menu() { return menu },
    close,
    openAt,
    moveToParticipant,
    divideHere,
    unsetTime,
    makeInstant,
    splitAtPlayhead,
    editEventArgs,
  }
}
