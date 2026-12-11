// The menu on a right-clicked timeline bar: move an utterance to another
// participant, divide, split or merge annotations, make one
// instant, or edit the arguments of the event it records.

import { cutAnnotation, mergeAnnotations } from '../document/docOps.js'
import { newId } from '@mumo/core'
import type { Annotation } from '@mumo/core'
import type { CommitEntry } from '@mumo/timeline'
import type { createEntityTools } from '../annotation/entityTools.svelte.js'
import type { Session } from '../session.svelte.js'

export interface BarContextMenu {
  open: boolean
  x: number
  y: number
  barId: string
  timeAtClick: number
  constraint: string | null
  splitTime: number | null  // playhead time if within bar range, else null
  mergePrevious: string | null  // the annotation this one can be merged into, before it
  mergeNext: string | null      // ...and the one after, that can be merged into this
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
  const { store } = session
  const { entityTools } = app

  // Split a store annotation in two, the new one after it.
  // Timed: cut at splitTime — its children are divided at the same point.
  // symbolic_subdivision (no stored time): insert a new empty-anchor sibling; display
  // times redistribute automatically via docToTimeline.
  // symbolic_association is one per parent, so there is nothing to split.
  function splitAnnotation(barId: string, splitTime: number): void {
    const ann = store.getAnnotation(barId)
    if (!ann) return
    const tierId = ann.features.tierId
    const constraint = store.resolveTierConstraint(tierId)
    if (constraint === 'symbolic_association') return
    if (!ann.anchors.some(a => a.type === 'time')) {
      if (constraint !== 'symbolic_subdivision') return
      addPart(ann, ann.type ?? '')
      return
    }
    // Cutting changes one annotation and adds another; a suggestion carries
    // one change, so there is no cutting while changes are tracked.
    if (session.suggestMode) return
    if (cutAnnotation(store, barId, splitTime) !== null) app.pushTimelineData()
  }

  /** Add a part to a symbolic subdivision, after `ann` — or suggest one. */
  function addPart(ann: Annotation, label: string): void {
    const features = { ...ann.features as Record<string, unknown> }
    if (session.suggestMode) {
      store.addSuggestion({ type: 'annotation:add', annotation: { id: newId(), type: label, anchors: [], features } }, 'user:local')
    } else {
      store.addAnnotation(label, [], features, undefined, ann.id)
    }
    app.pushTimelineData()
  }
  /** The annotations before and after `ann` that it can merge with: its
   *  neighbours on the same tier under the same parent — in time for timed
   *  annotations, in the list for a symbolic subdivision. */
  function mergeNeighbours(ann: Annotation): [string | null, string | null] {
    const tierId = ann.features.tierId
    if (!tierId) return [null, null]
    const constraint = store.resolveTierConstraint(tierId)
    const timeOf = (a: Annotation) => a.anchors.find(x => x.type === 'time')
    const timed = !!timeOf(ann)
    if (!timed && constraint !== 'symbolic_subdivision') return [null, null]
    const siblings = store.getOrderedAnnotations(tierId, ann.features.parentAnnId).filter(other =>
      other.features.tokenNodeId === ann.features.tokenNodeId &&
      other.features.blockNodeId === ann.features.blockNodeId &&
      !!timeOf(other) === timed)
    if (timed) siblings.sort((x, y) => timeOf(x)!.start - timeOf(y)!.start)
    const index = siblings.findIndex(other => other.id === ann.id)
    if (index === -1) return [null, null]
    return [siblings[index - 1]?.id ?? null, siblings[index + 1]?.id ?? null]
  }

  function mergeWithPrevious() {
    const { barId, mergePrevious } = menu
    close()
    if (mergePrevious && mergeAnnotations(store, mergePrevious, barId)) app.pushTimelineData()
  }

  function mergeWithNext() {
    const { barId, mergeNext } = menu
    close()
    if (mergeNext && mergeAnnotations(store, barId, mergeNext)) app.pushTimelineData()
  }

  let menu = $state<BarContextMenu>({ open: false, x: 0, y: 0, barId: '', timeAtClick: 0, constraint: null, splitTime: null, mergePrevious: null, mergeNext: null, uttParticipant: null, canMakeInstant: false })
  function close() { menu = { ...menu, open: false } }

  function openAt(barId: string, timeAtClick: number, clientX: number, clientY: number) {
    const bar = session.timelineData.bars.find(b => b.nodeId === barId)
    if (!bar) return
    const constraint = bar.constraint ?? null

    // "Split at playhead" for any tier annotation that can be split (an
    // association is one per parent). Bar display times, so a
    // symbolic_subdivision (no stored time anchor) also works.
    const ann = store.getAnnotation(barId)
    const splittable = !!ann?.features.tierId && constraint !== 'symbolic_association'
    // A timed split or a merge cannot be suggested (see splitAnnotation).
    const tracked = session.suggestMode
    const timed = !!ann?.anchors.some(anchor => anchor.type === 'time')
    const splitTime = (splittable && !(tracked && timed) && session.playhead > bar.start + 0.001 && session.playhead < bar.end - 0.001)
      ? session.playhead : null
    const [mergePrevious, mergeNext] = ann && !tracked ? mergeNeighbours(ann) : [null, null]

    const uttParticipant = bar.type === 'utterance' ? (session.timelineData.lanes.find(l => l.id === bar.laneId)?.participant ?? null) : null

    const canMakeInstant = bar.type === 'annotation' && !bar.locked && !bar.suggestionKind && constraint === null
      && bar.end > bar.start && !!ann?.anchors.some(anchor => anchor.type === 'time')
      && !session.timelineData.bars.some(other => other.parentNodeId === bar.nodeId)

    menu = { open: true, x: clientX, y: clientY, barId, timeAtClick, constraint, splitTime, mergePrevious, mergeNext, uttParticipant, canMakeInstant }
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
    addPart(ann, '')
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
    makeInstant,
    splitAtPlayhead,
    mergeWithPrevious,
    mergeWithNext,
    editEventArgs,
  }
}
