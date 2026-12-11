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
// A box belongs to keyframes, not to a span. Drawing puts one keyframe on
// the chosen tier at the frame on screen: an instant annotation, and the box
// shows on that frame only. To have it last, select it, go to another frame
// and draw it again there: it
// then shows from its first keyframe to its last, interpolated in between,
// and the annotation spans exactly that. Moving/resizing the selected box
// sets the keyframe at the frame on screen.

import {
  BOX_VISIBLE_SLOP_SEC, ConstraintError, boxVisibleAt, entityColor, fitSpanToKeyframes, isTokenLtId,
  keyframeSpanOf, removeKeyframe, setKeyframe, timeSpanOf, videoRegionOf, videoRegionsOf, withVideoRegion, withoutVideoRegion,
} from '@mumo/core'
import type { AnchorJSON, AnnotationJSON, ArtifactRectangleJSON, ID, TierDef, VideoBoxKeyframeJSON } from '@mumo/core'
import { TRACK_COLORS, VideoBoxPlugin } from '@mumo/media-player'
import type { MediaPlayer, VideoBox } from '@mumo/media-player'
import { notify } from '../shell/ask.svelte.js'
import type { Session } from '../session.svelte.js'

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
  /** Whether the video's editing tools (the tool strip beside it) are out. */
  let toolsShown = $state(false)
  /** One overlay per player, keyed by player id. */
  const overlays = new Map<string, { player: MediaPlayer; overlay: VideoBoxPlugin }>()
  /** The player the user last drew/edited/selected in: where "this frame" is. */
  let activePlayerId: string | null = null

  /** Tiers a box can go on: top-level, time-aligned annotation tiers. */
  const boxTiers = $derived(session.tiers.filter(t =>
    !t.parentTierId && !t.isUttTier && !t.trackRef && !isTokenLtId(t.linguisticTypeId ?? '')))
  /** The selected tier, when a box can go on it: where drawing puts boxes. */
  const selectedBoxTier = $derived(boxTiers.find(t => `ann:${t.id}` === session.selectedLaneId))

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
      if (regions.length === 0) continue
      const entities = store.entitiesFor(ann.id)
      const label = entities.length > 0 ? entities.map(e => e.name).join(', ') : labelOf(ann.type, tiers.get(ann.features.tierId ?? ''))
      const color = entities[0] ? entityColor(entities[0]) : colorFor(label)  // same colour as its mentions in the transcript
      for (const region of regions) {
        const list = byKey.get(region.mediaKey) ?? []
        list.push({ id: ann.id, label, color, keyframes: region.keyframes })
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

  function _wire(player: MediaPlayer, overlay: VideoBoxPlugin): void {
    const touch = () => { activePlayerId = player.id }
    overlay.onCreate = (box, t, client, fresh) => { touch(); _create(player, box, t, client, fresh) }
    overlay.onEdit = (id, box, t) => { touch(); _edit(player, id, box, t) }
    overlay.onSelect = (id) => { touch(); app.selectAnnotation(id) }
    overlay.onLabel = (id, [x, y]) => { touch(); app.selectAnnotation(id); app.editLabel(id, x, y) }
    overlay.onContextMenu = (id, [x, y]) => { touch(); app.linkEntity(id, x, y) }
  }

  // ── Edits ────────────────────────────────────────────────────────────────

  function _refuse(message: string): void { void notify(message) }

  /** The tier a box drawn in video `key` goes on: the selected tier, unless it
   *  is tied to another video — then the same participant's tier for this
   *  video (a tier per video per animal: pick the animal once, draw in any
   *  camera). Refuses, with a message, when there is nowhere for it to go. */
  function _tierFor(key: string): ID | null {
    const target = selectedBoxTier ?? boxTiers.find(t => !t.videoKey || t.videoKey === key) ?? boxTiers[0]
    if (!target) { _refuse('Add a tier for the boxes first'); return null }
    if (!selectedBoxTier) session.selectedLaneId = `ann:${target.id}`  // show where it went
    if (!target.videoKey || target.videoKey === key) return target.id
    const sibling = target.participant
      ? boxTiers.find(t => t.videoKey === key && t.participant === target.participant)
      : undefined
    if (sibling) return sibling.id
    _refuse(`Tier “${target.name}” is tied to ${fileName(target.videoKey)}, not this video. Choose a tier for this video`
      + (target.participant ? ` (or add one for ${target.participant} tied to it).` : ', or give the tiers of one animal the same participant so drawing can switch between them.'))
    return null
  }

  /** The time an edit at `t` lands on: a keyframe already there (within what
   *  shows as the same frame) is the one edited, not a sliver beside it. */
  function _keyTime(keyframes: readonly VideoBoxKeyframeJSON[], t: number): number {
    const near = keyframes.reduce<VideoBoxKeyframeJSON | null>((best, k) =>
      Math.abs(k.t - t) <= BOX_VISIBLE_SLOP_SEC && (!best || Math.abs(k.t - t) < Math.abs(best.t - t)) ? k : best, null)
    return near ? near.t : +t.toFixed(3)
  }

  /** New anchors for `ann` after its keyframes changed. An annotation that is
   *  only a box spans exactly its keyframes; one that had a span of its own
   *  (drawn on the timeline, then given a box) keeps it, widened if need be. */
  function _withSpan(ann: Pick<AnnotationJSON, 'anchors'>, anchors: AnchorJSON[]): AnchorJSON[] {
    const span = timeSpanOf(ann), was = keyframeSpanOf(ann.anchors), now = keyframeSpanOf(anchors)
    if (!span || !now) return anchors
    const boxOnly = !!was && Math.abs(was.start - span.start) < 1e-3 && Math.abs(was.end - span.end) < 1e-3
    if (boxOnly) return fitSpanToKeyframes(anchors)
    const start = Math.min(span.start, now.start), end = Math.max(span.end, now.end)
    return anchors.map(a => a.type === 'time' ? { ...a, start, end } : a)
  }

  /** Write `ann`'s box keyframes in video `key`; says why when the tier has no room. */
  function _setKeyframes(ann: AnnotationJSON, key: string, keyframes: VideoBoxKeyframeJSON[]): boolean {
    const anchors = _withSpan(ann, withVideoRegion(ann.anchors, { type: 'video-region', mediaKey: key, keyframes }))
    const violation = store.updateAnnotation(ann.id, { anchors })
    if (violation) _refuse(violation.kind === 'sibling_overlap' ? 'Can’t take the box to this frame — another annotation on this tier is in the way.' : violation.message)
    return !violation
  }

  function _create(player: MediaPlayer, box: ArtifactRectangleJSON, at: number, client: [number, number], fresh = false): void {
    if (session.suggestMode) { _refuse('Boxes can’t be drawn in suggest mode yet.'); return }
    const key = mediaKeyOf(player)
    const tierId = _tierFor(key)
    if (!tierId) return
    const onTier = session.annotations.filter(a => a.features.tierId === tierId)

    // Where the tier already has something at this frame, the box goes on that:
    // a keyframe for the box it has here, or its first box in this video (the
    // same animal in another camera, or a span the tracker's naming was coded on).
    const host = onTier.find(a => { const s = timeSpanOf(a); return s && s.start - BOX_VISIBLE_SLOP_SEC <= at && at <= s.end + BOX_VISIBLE_SLOP_SEC })
    if (host) {
      const region = videoRegionOf(host, key)
      const isFirstBox = videoRegionsOf(host).length === 0
      const keyframes = region ? setKeyframe(region.keyframes, _keyTime(region.keyframes, at), box) : [{ t: +at.toFixed(3), ...box }]
      if (!_setKeyframes(host, key, keyframes)) return
      app.selectAnnotation(host.id)
      if (isFirstBox && !host.type && store.entitiesFor(host.id).length === 0) app.editLabel(host.id, client[0], client[1])
      return
    }

    // A box of this tier is selected: drawing carries it on to this frame —
    // redrawn here, it now runs to here from where it was. (Redrawing is
    // quicker than adjusting.) A tier can hold separate boxes one after
    // another — the animal left and came back: deselect first, or draw with
    // Shift (`fresh`), to start one.
    const selected = session.selectedId && !fresh ? onTier.find(a => a.id === session.selectedId) : undefined
    if (selected && videoRegionsOf(selected).length > 0) {
      const region = videoRegionOf(selected, key)
      if (_setKeyframes(selected, key, region ? setKeyframe(region.keyframes, _keyTime(region.keyframes, at), box) : [{ t: +at.toFixed(3), ...box }])) app.selectAnnotation(selected.id)
      return
    }

    // Otherwise a new box: one keyframe, an instant on the tier.
    const t = +at.toFixed(3)
    try {
      const ann = store.addAnnotation('', [{ type: 'time', start: t, end: t }, { type: 'video-region', mediaKey: key, keyframes: [{ t, ...box }] }], { tierId })
      app.selectAnnotation(ann.id)
      app.editLabel(ann.id, client[0], client[1])
    } catch (e) {
      if (e instanceof ConstraintError) _refuse(e.message)
      else throw e
    }
  }

  /** Set box `id`'s keyframe at `t` in `player`'s video; the annotation's span follows its keyframes. */
  function _edit(player: MediaPlayer, id: ID, box: ArtifactRectangleJSON, t: number): void {
    if (session.suggestMode) { _refuse('Boxes can’t be edited in suggest mode yet.'); return }
    const key = mediaKeyOf(player)
    const ann = store.getAnnotation(id)
    const region = ann && videoRegionOf(ann, key)
    if (!ann || !region) return
    _setKeyframes(ann, key, setKeyframe(region.keyframes, _keyTime(region.keyframes, t), box))
  }

  /** The selected annotation's box in a video, preferring the video the user last worked in. */
  function _selected(showingNow: boolean): { ann: AnnotationJSON; player: MediaPlayer; overlay: VideoBoxPlugin; keyframes: readonly VideoBoxKeyframeJSON[] } | null {
    const ann = session.selectedId ? store.getAnnotation(session.selectedId) : undefined
    if (!ann) return null
    const entries = [...overlays.values()].sort((a, b) => Number(b.player.id === activePlayerId) - Number(a.player.id === activePlayerId))
    for (const { player, overlay } of entries) {
      const region = videoRegionOf(ann, mediaKeyOf(player))
      if (!region) continue
      if (!showingNow || boxVisibleAt(region.keyframes, overlay.time)) return { ann, player, overlay, keyframes: region.keyframes }
    }
    return null
  }
  const _selectedHere = () => _selected(true)
  const _hasKeyframeAt = (keyframes: readonly VideoBoxKeyframeJSON[], t: number) => keyframes.some(k => Math.abs(k.t - t) <= BOX_VISIBLE_SLOP_SEC)

  /** Remove the selected box's keyframe at the frame on screen (the box then
   *  runs between the keyframes left). A box's last keyframe goes only with
   *  the box: allowed when the annotation still has a box in another video,
   *  otherwise delete the annotation. */
  function removeKeyframeHere(): void {
    const here = _selectedHere()
    if (!here) return
    const { ann, player, overlay } = here
    const key = mediaKeyOf(player)
    const region = videoRegionOf(ann, key)!
    if (region.keyframes.length <= 1) {
      if (videoRegionsOf(ann).length > 1) store.updateAnnotation(ann.id, { anchors: _withSpan(ann, withoutVideoRegion(ann.anchors, key)) })
      else _refuse('A box keeps at least one keyframe — delete the annotation to remove the box.')
      return
    }
    if (!_hasKeyframeAt(region.keyframes, overlay.time)) return
    _setKeyframes(ann, key, removeKeyframe(region.keyframes, _keyTime(region.keyframes, overlay.time)))
  }

  return {
    get drawMode() { return drawMode },
    /** Picking the box tool brings the tools out. */
    set drawMode(on: boolean) { drawMode = on; if (on) toolsShown = true },
    toggleDrawMode() { drawMode = !drawMode; if (drawMode) toolsShown = true },
    get toolsShown() { return toolsShown },
    /** Putting the tools away goes back to selecting. */
    set toolsShown(on: boolean) { toolsShown = on; if (!on) drawMode = false },
    /** The tier drawing puts boxes on: the selected tier (else the first that can take one). */
    get targetTierId() { return selectedBoxTier?.id ?? boxTiers[0]?.id ?? null },
    get boxTiers() { return boxTiers },
    removeKeyframeHere,
    /** Whether the selected annotation has a box showing in a video right now. */
    selectedBoxVisible: () => _selectedHere() !== null,
    syncPlayers,
  }
}
