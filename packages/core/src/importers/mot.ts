/**
 * MOT (Multiple Object Tracking) CSV importer.
 *
 * Expects the standard MOT benchmark format:
 *   <frame>, <id>, <bb_left>, <bb_top>, <bb_width>, <bb_height>, <conf>, <x>, <y>, <z>
 *
 * <id> is only used to GROUP rows into tracks and to label them (`track-${id}`)
 * — each resulting Track still gets its own fresh internal id — so it's taken
 * as an opaque, non-empty string rather than parsed as a number: a named
 * tracking id (e.g. an individual animal's name, "Jo") works exactly like a
 * numeric one.
 *
 * Frames are 1-indexed in the file; converted to 0-based on import.
 * Pixel coordinates are normalized to center-based [0, 1] using videoWidth/videoHeight.
 * World-space columns (x, y, z) are ignored; use the COCO or DLC importer for world tracks.
 */

import type { TrackSetStore, TrackSet } from '../track-store.js'
import type { ID } from '../types.js'

export interface MotImportOpts {
  /** Raw MOT CSV string (may include comment lines starting with '#'). */
  csv: string
  /** Name for the resulting TrackSet. */
  name: string
  /** Filename of the associated video within the .mumo archive. */
  videoRef: string
  /** Frame rate in Hz. */
  frameRate: number
  /** Video pixel width for coordinate normalization. */
  videoWidth: number
  /** Video pixel height for coordinate normalization. */
  videoHeight: number
  /** Overrides the default `track-${id}` naming. */
  nameFor?: (id: string) => string
}

export interface MotImportIntoOpts {
  /** Raw MOT CSV string (may include comment lines starting with '#'). */
  csv: string
  /** Video pixel width for coordinate normalization. */
  videoWidth: number
  /** Video pixel height for coordinate normalization. */
  videoHeight: number
  /** Overrides the default `track-${id}` naming. */
  nameFor?: (id: string) => string
}

interface MotRow {
  frame: number
  id:    string
  xl:    number
  yt:    number
  bw:    number
  bh:    number
  conf:  number
}

function parseMotRows(csv: string): MotRow[] {
  const rows: MotRow[] = []

  for (const line of csv.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const c = trimmed.split(',')
    const frame = parseInt(c[0]!, 10) - 1  // MOT is 1-indexed -> 0-based
    const id    = (c[1] ?? '').trim()
    const xl    = parseFloat(c[2]!)
    const yt    = parseFloat(c[3]!)
    const bw    = parseFloat(c[4]!)
    const bh    = parseFloat(c[5]!)
    const rawConf = parseFloat(c[6]!)

    if (isNaN(frame) || !id) continue

    rows.push({
      frame, id, xl, yt, bw, bh,
      // conf=-1 is the MOT convention for "ignored/not evaluated"; treat as 1.0
      conf: isNaN(rawConf) || rawConf < 0 ? 1.0 : rawConf,
    })
  }
  return rows
}

/**
 * Parse MOT CSV and add tracks+detections into an EXISTING TrackSet (unlike
 * importMot(), which always creates a fresh one) — e.g. seeding a session's
 * already-curated 'clean' TrackSet from a prior human-reviewed MOT export,
 * alongside a separately-imported 'raw' set. Returns the number of tracks added.
 */
export function importMotInto(store: TrackSetStore, trackSetId: ID, opts: MotImportIntoOpts): number {
  const rows = parseMotRows(opts.csv)

  const trackMap = new Map<string, MotRow[]>()
  for (const row of rows) {
    const existing = trackMap.get(row.id)
    if (existing) existing.push(row)
    else trackMap.set(row.id, [row])
  }

  const { videoWidth: vW, videoHeight: vH } = opts
  let count = 0

  for (const [id, detections] of trackMap) {
    let frameMin = Infinity, frameMax = -Infinity
    for (const d of detections) {
      if (d.frame < frameMin) frameMin = d.frame
      if (d.frame > frameMax) frameMax = d.frame
    }
    if (!isFinite(frameMin)) continue

    const track = store.addTrack(trackSetId, {
      name: opts.nameFor ? opts.nameFor(id) : `track-${id}`,
      type: 'bbox',
      coordinateSpace: 'video',
      frameStart: frameMin,
      frameCount: frameMax - frameMin + 1,
    })
    if (!track) continue
    count++

    for (const det of detections) {
      store.setDetection(trackSetId, track.id, det.frame, [
        (det.xl + det.bw / 2) / vW,
        (det.yt + det.bh / 2) / vH,
        det.bw / vW,
        det.bh / vH,
        det.conf,
      ])
    }
  }

  return count
}

export function importMot(store: TrackSetStore, opts: MotImportOpts): TrackSet {
  const ts = store.addTrackSet(opts.name, opts.videoRef, opts.frameRate)
  importMotInto(store, ts.id, {
    csv: opts.csv, videoWidth: opts.videoWidth, videoHeight: opts.videoHeight,
    ...(opts.nameFor ? { nameFor: opts.nameFor } : {}),
  })
  return store.getTrackSet(ts.id) ?? ts
}
