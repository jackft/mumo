// What the timeline shows: lanes and bars built from the transcript, the
// tiers and plugins' lanes; ticks for screenshots; arcs for relations; and
// the signal rows that come from the document rather than the audio.

import type { Node } from 'prosemirror-model'
import { SvelteMap } from 'svelte/reactivity'
import { schema } from '@mumo/core'
import type { ImageProvenance, PMNode } from '@mumo/core'
import { pluginLanesToTimeline } from '@mumo/plugin-host'
import type { ArcItem, SignalChannel, TickMark, TierIntervalOverlay } from '@mumo/timeline'
import { docToTimeline } from './docToTimeline.js'
import type { Session } from './session.svelte.js'

export interface TimelineDataDeps {
  /** Signal rows changed: hand them to the timeline. */
  readonly flushSignals: () => void
}

// vel-x/vel-y rows (SignalChannel, kind 'series') for any tier with a
// linked track — own dedicated row per axis below that tier's lane.
// 'series' is the one general "quantitative value over time" mechanism,
// shared with tracking-fixer's identical use of it.
const MOTION_SIGNAL_ROW_H = 26
const MOTION_VX_COLOR = 0xE84040
const MOTION_VY_COLOR = 0x40C040

export function createTimelineData(session: Session, app: TimelineDataDeps) {
  const { store, trackStore, tokenStore, pluginHost, view } = session

  // Rebuilt by push() alongside the rest of the timeline data, and merged
  // into the same setSignals() call the media session makes for audio
  // waveform/spectrogram channels (setSignals replaces its whole array, so
  // these can't be pushed via their own separate call without clobbering
  // whichever of the two was set more recently).
  let motionSignals = $state<SignalChannel[]>([])

  /** The document plugins were last told about (documents are immutable,
   *  so a new one means a real change). */
  let _announcedDoc: Node | null = null

  function _extractScreenshotTicks(doc: Node): TickMark[] {
    const ticks: TickMark[] = []
    doc.forEach(block => {
      if (block.type !== schema.nodes['visualization']) return
      const p       = (block.attrs.participant as string) || ''
      const vizType = (block.attrs.type as string) || 'visualization'
      const laneId = p ? `viz:spk:${p}:${vizType}` : `viz:${vizType}`

      // One tick per screenshot image, anchored to the video capture time (not the block time)
      block.descendants(n => {
        if (n.type !== schema.nodes['image']) return
        const prov = n.attrs.provenance as ImageProvenance | null
        if (!prov || prov.kind !== 'screenshot') return
        ticks.push({
          id: n.attrs.id as string,
          timeSeconds: prov.mediaTimeMs / 1000,
          laneId,
        })
      })
    })
    return ticks
  }

  function _buildMotionSignals(): SignalChannel[] {
    const channels: SignalChannel[] = []
    for (const tier of session.tiers) {
      if (!tier.trackRef) continue
      const ts = trackStore.getTrackSet(tier.trackRef.trackSetId)
      if (!ts) continue
      const pts = trackStore.trajectory(tier.trackRef.trackSetId, tier.trackRef.trackId)
      if (pts.length < 2) continue
      const vx: Array<[number, number]> = []
      const vy: Array<[number, number]> = []
      for (let i = 1; i < pts.length; i++) {
        const t = pts[i]!.frame / ts.frameRate
        // Actual elapsed time between the two points, not a fixed 1/frameRate
        // step — trajectory() only returns frames with a real detection, so
        // consecutive points can be many frames apart across a gap.
        const dtActual = (pts[i]!.frame - pts[i - 1]!.frame) / ts.frameRate
        vx.push([t, (pts[i]!.x - pts[i - 1]!.x) / dtActual])
        vy.push([t, (pts[i]!.y - pts[i - 1]!.y) / dtActual])
      }
      channels.push({ id: `motion:${tier.id}:vx`, label: `${tier.name} vel-x`, kind: 'series', height: MOTION_SIGNAL_ROW_H, color: MOTION_VX_COLOR, samples: vx })
      channels.push({ id: `motion:${tier.id}:vy`, label: `${tier.name} vel-y`, kind: 'series', height: MOTION_SIGNAL_ROW_H, color: MOTION_VY_COLOR, samples: vy })
    }
    return channels
  }

  /** Rebuild the timeline's lanes and bars now. */
  function push() {
    const trackPresence = new SvelteMap<string, { startSeconds: number; endSeconds: number }>()
    for (const tier of session.tiers) {
      if (!tier.trackRef) continue
      const range = trackStore.presenceRange(tier.trackRef.trackSetId, tier.trackRef.trackId)
      if (range) trackPresence.set(tier.id, range)
    }
    const data = docToTimeline(session.timelineDoc, session.tiers, session.annotations, tokenStore, session.lingTypes, trackPresence, store)
    session.timelineData = data
    const plugin = pluginLanesToTimeline(pluginHost.lanes())
    const arcs: ArcItem[] = store.allRelations().map(r => ({ id: r.id, sourceBarId: r.source, targetBarId: r.target, ...(r.type ? { label: r.type } : {}) }))
    session.timeline?.setData({
      lanes: [...data.lanes.filter(l => !isLaneHidden(l.id)), ...plugin.lanes.filter(l => !isLaneHidden(l.id))],
      bars:  [...data.bars, ...plugin.bars],
      ticks: _extractScreenshotTicks(session.timelineDoc),
      arcs,
    })
    motionSignals = _buildMotionSignals()
    app.flushSignals()
    // Tell plugins the transcript changed — only when it has. This function
    // also runs when plugins' own surfaces change; announcing a document
    // change then would wake them, which changes their surfaces, forever.
    if (session.timelineDoc !== _announcedDoc) {
      _announcedDoc = session.timelineDoc
      store.emit('doc:change', session.timelineDoc as PMNode)
    }
  }

  /** How deep a lane sits under its parent tiers (for indenting). */
  function laneMenuDepth(laneId: string, depth?: number): number {
    if (session.timelineData.lanes.find(l => l.id === laneId)?.type === 'participant') return 0
    if (laneId.startsWith('tokens:')) return 1
    if (laneId.startsWith('ann:')) {
      const tier = session.tiers.find(t => t.id === laneId.slice(4))
      return 1 + (tier?.parentTierId ? laneMenuDepth(`ann:${tier.parentTierId}`) : 0)
    }
    return depth ?? 0
  }

  /** Hidden itself, or under a hidden parent. */
  function isLaneHidden(laneId: string): boolean {
    if (view.hiddenLaneIds.has(laneId)) return true
    if (laneId.startsWith('tokens:')) {
      // Hidden if the corresponding utterance lane for the same participant is hidden
      const tokenLane = session.timelineData.lanes.find(l => l.id === laneId)
      if (tokenLane && session.timelineData.lanes.some(l => l.type === 'participant' && l.participant === tokenLane.participant && view.hiddenLaneIds.has(l.id))) return true
      return false
    }
    if (laneId.startsWith('ann:')) {
      const tier = session.tiers.find(t => t.id === laneId.slice(4))
      if (tier?.parentTierId && isLaneHidden(`ann:${tier.parentTierId}`)) return true
      if (tier?.participant) {
        // Hidden if any utterance lane for this participant is hidden
        if (session.timelineData.lanes.some(l => l.type === 'participant' && l.participant === tier.participant && view.hiddenLaneIds.has(l.id))) return true
      }
    }
    return false
  }

  /** Refresh the tier intervals drawn over the signal rows that ask for them. */
  function resolveOverlayTiers(): void {
    const needsUpdate = session.mediaSignals.some(s => s.overlayTierIds && s.overlayTierIds.length > 0)
    if (!needsUpdate) return
    session.mediaSignals = session.mediaSignals.map(s => {
      if (!s.overlayTierIds || s.overlayTierIds.length === 0) return s
      const overlayTiers: TierIntervalOverlay[] = s.overlayTierIds.flatMap(tierId => {
        const tierDef = store.getTier(tierId)
        if (!tierDef) return []
        const intervals = store.allAnnotations()
          .filter(ann => ann.features.tierId === tierId)
          .flatMap(ann => {
            const ta = ann.anchors.find(a => a.type === 'time')
            if (!ta || ta.type !== 'time') return []
            return [{ start: ta.start, end: ta.end, label: ann.type }]
          })
          .sort((a, b) => a.start - b.start)
        return [{ tierId, label: tierDef.name, intervals }]
      })
      return { ...s, overlayTiers }
    })
    app.flushSignals()
  }

  /** Choose which annotation tiers are drawn over a spectrogram channel.
   *  signalId: e.g. "${playerId}:spectrogram:ch0"; tierIds: empty to clear. */
  function setSignalOverlayTiers(signalId: string, tierIds: string[]): void {
    session.mediaSignals = session.mediaSignals.map(s =>
      s.id === signalId ? { ...s, overlayTierIds: tierIds } : s
    )
    resolveOverlayTiers()
  }

  return {
    get motionSignals() { return motionSignals },
    push,
    laneMenuDepth,
    isLaneHidden,
    resolveOverlayTiers,
    setSignalOverlayTiers,
  }
}
