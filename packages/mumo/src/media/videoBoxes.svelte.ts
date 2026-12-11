// Video boxes: hand-drawn, keyframed boxes on any of the loaded videos,
// stored as timeline annotations.
//
// A box is an ordinary annotation on a tier — its `time` anchor is when the
// box is shown, its value is the label — plus a `video-region` anchor per
// video it is boxed in (see @mumo/core video-region.ts). That one shape
// serves both ways of organising the work:
//   · a tier per tracker (observer): boxes labelled with what they named
//     (the value, typically from the tier's controlled vocabulary);
//   · a tier per animal: the tier itself says who — unlabelled boxes show
//     the tier's name.
// A box can also be linked to entities (the document's registry of who's
// who, shared with the transcript): a linked box shows the entity's name and
// its transcript colour, whatever the tier or value says.
// Tiers never hold overlapping annotations, so a tier has one box per video
// at a time; the same animal seen by two cameras at once is ONE annotation
// with a box in each — or, when what each camera sees differs, a tier per
// video per animal: a tier can be tied to one video (TierDef.videoKey), and
// then only takes boxes drawn there.
//
// Drawing puts a box on the chosen tier at the frame on screen: inside an
// existing annotation it gives that annotation a box in this video,
// otherwise it makes a new annotation running DEFAULT_SPAN_SEC (or up to the
// next annotation). Moving/resizing sets a keyframe at the frame on screen.

import {
  ConstraintError, boxAt, entityColor, isTokenLtId, removeKeyframe, setKeyframe, timeSpanOf,
  videoRegionOf, videoRegionsOf, withVideoRegion, withoutVideoRegion,
} from '@mumo/core'
import type { ArtifactRectangleJSON, ID, TierDef } from '@mumo/core'
import { TRACK_COLORS, VideoBoxPlugin } from '@mumo/media-player'
import type { MediaPlayer, VideoBox } from '@mumo/media-player'
import { notify } from '../shell/ask.svelte.js'
import type { Session } from '../session.svelte.js'

/** How long a freshly drawn box lasts on its tier (seconds), unless the next annotation comes sooner. */
const DEFAULT_SPAN_SEC = 2

export interface VideoBoxesDeps {
  /** Every loaded media player; each video gets its own box overlay. */
  readonly players: readonly MediaPlayer[]
  /** Select an annotation everywhere (timeline, inspector, overlays). */
  readonly selectAnnotation: (id: ID | null) => void
  /** Open the label editor for an annotation at a screen point. */
  readonly editLabel: (id: ID, clientX: number, clientY: number) => void
  /** Open the entity picker for an annotation at a screen point. */
  readonly linkEntity: (id: ID, clientX: number, clientY: number) => void
  /** Read to re-render when entities or their links change. */
  readonly entityVersion: () => unknown
  /** Makes an overlay (tests pass a fake). */
  readonly createOverlay?: () => VideoBoxPlugin
}

/** Which video a box belongs to: the file's path, else its filename (stable across reloads). */
export function mediaKeyOf(player: Pick<MediaPlayer, 'track' | 'state'>): string {
  return player.track?.path ?? player.state?.filename ?? ''
}

/** A media key as shown to the user: the file's name without its folders. */
export function fileName(mediaKey: string): string {
  return mediaKey.split(/[\\/]/).pop() || mediaKey
}

export function createVideoBoxes(session: Session, app: VideoBoxesDeps) {
  const { store } = session
  const makeOverlay = app.createOverlay ?? (() => new VideoBoxPlugin())

  let drawMode = $state(false)
  let targetTierId = $state<ID | null>(null)
  /** One overlay per player, keyed by player id. */
  const overlays = new Map<string, { player: MediaPlayer; overlay: VideoBoxPlugin }>()
  /** The player the user last drew/edited/selected in: where "this frame" is. */
  let activePlayerId: string | null = null

  /** Tiers a box can go on: top-level, time-aligned annotation tiers. */
  const boxTiers = $derived(session.tiers.filter(t =>
    !t.parentTierId && !t.isUttTier && !t.trackRef && !isTokenLtId(t.linguisticTypeId ?? '')))

  function colorFor(label: string): number {
    let h = 0
    for (let i = 0; i < label.length; i++) h = (h * 31 + label.charCodeAt(i)) >>> 0
    return TRACK_COLORS[h % TRACK_COLORS.length]!
  }

  /** What a box says without an entity: its value; failing that, when the tier
   *  names the animal itself (no vocabulary to choose from), the tier's
   *  participant, else its name. */
  function labelOf(value: string, tier: TierDef | undefined): string {
    if (value) return value
    if (!tier) return ''
    const vocabId = tier.linguisticTypeId ? store.getLinguisticType(tier.linguisticTypeId)?.vocabularyId : undefined
    return vocabId ? '' : (tier.participant || tier.name)
  }

  // ── Overlays: one per player ─────────────────────────────────────────────

  /** Give every player an overlay (dropping those of removed players), then redraw them all. */
  function syncPlayers(): void {
    const live = new Set(app.players.map(p => p.id))
    for (const [id, entry] of overlays) {
      if (live.has(id)) continue
      entry.player.removeVideoPlugin(entry.overlay.id)
      overlays.delete(id)
      if (activePlayerId === id) activePlayerId = null
    }
    for (const player of app.players) {
      if (overlays.has(player.id)) continue
      const overlay = makeOverlay()
      _wire(player, overlay)
      overlay.setDrawMode(drawMode)
      overlay.setSelected(session.selectedId)
      player.addVideoPlugin(overlay)  // queued until the player has a video canvas (audio never does)
      overlays.set(player.id, { player, overlay })
    }
    syncBoxes()
  }

  /** Annotations → each overlay's boxes (those in its video). */
  function syncBoxes(): void {
    const tiers = new Map(session.tiers.map(t => [t.id, t]))
    const byKey = new Map<string, VideoBox[]>()
    for (const ann of session.annotations) {
      const regions = videoRegionsOf(ann)
      const span = timeSpanOf(ann)
      if (regions.length === 0 || !span) continue
      const entities = store.entitiesFor(ann.id)
      const label = entities.length > 0 ? entities.map(e => e.name).join(', ') : labelOf(ann.type, tiers.get(ann.features.tierId ?? ''))
      const color = entities[0] ? entityColor(entities[0]) : colorFor(label)  // same colour as its mentions in the transcript
      for (const region of regions) {
        const list = byKey.get(region.mediaKey) ?? []
        list.push({ id: ann.id, label, color, start: span.start, end: span.end, keyframes: region.keyframes })
        byKey.set(region.mediaKey, list)
      }
    }
    for (const { player, overlay } of overlays.values()) {
      overlay.setTimeOffset(player.track?.offsetSec ?? 0)
      overlay.setBoxes(byKey.get(mediaKeyOf(player)) ?? [])
    }
  }

  $effect(() => { void app.players; syncPlayers() })
  $effect(() => { void session.annotations; void session.tiers; void app.entityVersion(); syncBoxes() })
  $effect(() => { const id = session.selectedId; for (const { overlay } of overlays.values()) overlay.setSelected(id) })
  $effect(() => { const on = drawMode; for (const { overlay } of overlays.values()) overlay.setDrawMode(on) })
  // A tier that went away is no longer a target.
  $effect(() => { if (targetTierId && !boxTiers.some(t => t.id === targetTierId)) targetTierId = null })

  function _wire(player: MediaPlayer, overlay: VideoBoxPlugin): void {
    const touch = () => { activePlayerId = player.id }
    overlay.onCreate = (box, t, client) => { touch(); _create(player, box, t, client) }
    overlay.onEdit = (id, box, t) => { touch(); _edit(player, id, box, t) }
    overlay.onSelect = (id) => { touch(); app.selectAnnotation(id) }
    overlay.onLabel = (id, [x, y]) => { touch(); app.selectAnnotation(id); app.editLabel(id, x, y) }
    overlay.onContextMenu = (id, [x, y]) => { touch(); app.linkEntity(id, x, y) }
  }

  // ── Edits ────────────────────────────────────────────────────────────────

  function _refuse(message: string): void { void notify(message) }

  /** The tier a box drawn in video `key` goes on: the target tier, unless it
   *  is tied to another video — then the same participant's tier for this
   *  video (a tier per video per animal: pick the animal once, draw in any
   *  camera). Refuses, with a message, when there is nowhere for it to go. */
  function _tierFor(key: string): ID | null {
    const target = boxTiers.find(t => t.id === targetTierId) ?? boxTiers.find(t => !t.videoKey || t.videoKey === key) ?? boxTiers[0]
    if (!target) { _refuse('Add a tier for the boxes first (one per tracker, or one per animal).'); return null }
    if (!targetTierId) targetTierId = target.id
    if (!target.videoKey || target.videoKey === key) return target.id
    const sibling = target.participant
      ? boxTiers.find(t => t.videoKey === key && t.participant === target.participant)
      : undefined
    if (sibling) return sibling.id
    _refuse(`Tier “${target.name}” is tied to ${fileName(target.videoKey)}, not this video. Choose a tier for this video`
      + (target.participant ? ` (or add one for ${target.participant} tied to it).` : ', or give the tiers of one animal the same participant so drawing can switch between them.'))
    return null
  }

  function _create(player: MediaPlayer, box: ArtifactRectangleJSON, t: number, client: [number, number]): void {
    if (session.suggestMode) { _refuse('Boxes can’t be drawn in suggest mode yet.'); return }
    const key = mediaKeyOf(player)
    const tierId = _tierFor(key)
    if (!tierId) return
    const region = { type: 'video-region' as const, mediaKey: key, keyframes: [{ t, ...box }] }
    const onTier = session.annotations.filter(a => a.features.tierId === tierId)

    // Inside an existing annotation (the span where the tracker said the name, or
    // the same animal's box in another camera): give it a box in this video.
    const host = onTier.find(a => { const s = timeSpanOf(a); return s && s.start <= t && t <= s.end })
    if (host) {
      if (videoRegionOf(host, key)) {
        _refuse('This tier already has a box in this video at this time — a tier holds one box per video at a time. Use a tier per animal for simultaneous boxes.')
        return
      }
      const isFirstBox = videoRegionsOf(host).length === 0
      store.updateAnnotation(host.id, { anchors: withVideoRegion(host.anchors, region) })
      app.selectAnnotation(host.id)
      if (isFirstBox && !host.type && store.entitiesFor(host.id).length === 0) app.editLabel(host.id, client[0], client[1])
      return
    }

    const nextStart = Math.min(...onTier.map(a => timeSpanOf(a)?.start ?? Infinity).filter(s => s > t))
    let end = Math.min(t + DEFAULT_SPAN_SEC, nextStart)
    const duration = player.state?.duration
    if (duration) end = Math.min(end, duration + (player.track?.offsetSec ?? 0))
    if (end - t < 0.02) { _refuse('No room on this tier here — the next annotation starts right away.'); return }
    try {
      const ann = store.addAnnotation('', [{ type: 'time', start: +t.toFixed(3), end: +end.toFixed(3) }, region], { tierId })
      app.selectAnnotation(ann.id)
      app.editLabel(ann.id, client[0], client[1])
    } catch (e) {
      if (e instanceof ConstraintError) _refuse(e.message)
      else throw e
    }
  }

  /** Set box `id`'s keyframe at `t` in `player`'s video. Outside the
   *  annotation's span (the box was adjusted as a ghost) the span widens to
   *  reach `t` — refused when another annotation on the tier is in the way. */
  function _edit(player: MediaPlayer, id: ID, box: ArtifactRectangleJSON, t: number): void {
    if (session.suggestMode) { _refuse('Boxes can’t be edited in suggest mode yet.'); return }
    const ann = store.getAnnotation(id)
    const region = ann && videoRegionOf(ann, mediaKeyOf(player))
    const span = ann && timeSpanOf(ann)
    if (!ann || !region || !span) return
    const start = +Math.min(span.start, t).toFixed(3), end = +Math.max(span.end, t).toFixed(3)
    const anchors = withVideoRegion(ann.anchors, { ...region, keyframes: setKeyframe(region.keyframes, t, box) })
      .map(a => a.type === 'time' ? { ...a, start, end } : a)
    const violation = store.updateAnnotation(id, { anchors })
    if (violation) _refuse(violation.kind === 'sibling_overlap' ? 'Can’t extend the box to here — another annotation on this tier is in the way.' : violation.message)
  }

  /** The selected annotation's box in a video, preferring the video the user last worked in. */
  function _selected(showingNow: boolean): { ann: NonNullable<ReturnType<typeof store.getAnnotation>>; player: MediaPlayer; overlay: VideoBoxPlugin } | null {
    const ann = session.selectedId ? store.getAnnotation(session.selectedId) : undefined
    const span = ann && timeSpanOf(ann)
    if (!ann || !span) return null
    const entries = [...overlays.values()].sort((a, b) => Number(b.player.id === activePlayerId) - Number(a.player.id === activePlayerId))
    for (const { player, overlay } of entries) {
      const region = videoRegionOf(ann, mediaKeyOf(player))
      if (!region) continue
      const t = overlay.time
      if (!showingNow || (span.start <= t && t <= span.end && boxAt(region.keyframes, t))) return { ann, player, overlay }
    }
    return null
  }
  const _selectedHere = () => _selected(true)

  /** Extend the selected box to the frame on screen, where it is (its faint
   *  ghost): the keyboard way to keep a box going when the animal hasn't moved. */
  function extendHere(): void {
    const sel = _selected(false)
    if (!sel) return
    const t = sel.overlay.time
    const span = timeSpanOf(sel.ann)!
    if (span.start <= t && t <= span.end) return
    const box = boxAt(videoRegionOf(sel.ann, mediaKeyOf(sel.player))!.keyframes, t)
    if (box) _edit(sel.player, sel.ann.id, box, t)
  }
  /** Whether the selected box could be extended to the frame on screen. */
  function canExtendHere(): boolean {
    const sel = _selected(false)
    const span = sel && timeSpanOf(sel.ann)
    return !!sel && !!span && (sel.overlay.time < span.start || sel.overlay.time > span.end)
  }

  /** Remove the selected box's keyframe at the frame on screen (it re-interpolates).
   *  A box's last keyframe goes only with the box: allowed when the annotation
   *  still has a box in another video, otherwise delete the annotation. */
  function removeKeyframeHere(): void {
    const here = _selectedHere()
    if (!here) return
    const { ann, player, overlay } = here
    const key = mediaKeyOf(player)
    const region = videoRegionOf(ann, key)!
    if (region.keyframes.length <= 1) {
      if (videoRegionsOf(ann).length > 1) store.updateAnnotation(ann.id, { anchors: withoutVideoRegion(ann.anchors, key) })
      else _refuse('A box keeps at least one keyframe — delete the annotation to remove the box.')
      return
    }
    const keyframes = removeKeyframe(region.keyframes, overlay.time)
    if (keyframes.length === region.keyframes.length) return
    store.updateAnnotation(ann.id, { anchors: withVideoRegion(ann.anchors, { ...region, keyframes }) })
  }

  return {
    get drawMode() { return drawMode },
    set drawMode(on: boolean) { drawMode = on },
    toggleDrawMode() { drawMode = !drawMode },
    get targetTierId() { return targetTierId ?? boxTiers[0]?.id ?? null },
    set targetTierId(id: ID | null) { targetTierId = id },
    get boxTiers() { return boxTiers },
    removeKeyframeHere,
    extendHere,
    canExtendHere,
    /** Whether the selected annotation has a box showing in a video right now. */
    selectedBoxVisible: () => _selectedHere() !== null,
    syncPlayers,
  }
}
