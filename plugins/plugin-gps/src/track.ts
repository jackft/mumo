// A GPS track as the plugin keeps it in the document, and the arithmetic
// over one: where it is at a time, which of its points is nearest a place.

import type { GpsFix } from './gpmf.js'

/** A track, stored in the plugin's part of the document. Positions are
 *  three parallel lists — a long walk is thousands of points, and this
 *  keeps the stored form small. */
export interface GpsTrack {
  id: string
  /** Who or what carried the receiver, as the user names it. */
  name: string
  /** A CSS colour. */
  color: string
  /** Where it came from: read out of a GoPro recording, or a CSV file. */
  source: 'gopro' | 'csv'
  /** The video whose clock the track's times are on (its `LinkedMedia.key`):
   *  the track then moves with that video on the timeline. Absent: the
   *  times are on the document's own clock. */
  mediaKey?: string
  /** Seconds added to every time — the correction for a track whose clock
   *  is not the video's. */
  offset: number
  /** UTC (ms since 1970) at the track's time 0, when the source said. */
  startUtcMs?: number
  /** Seconds, ascending. */
  t: number[]
  /** Degrees, WGS84. */
  lat: number[]
  lon: number[]
}

export type Basemap = 'osm' | 'custom' | 'none'

export interface GpsConfig {
  tracks: GpsTrack[]
  /** What is drawn under the tracks. */
  basemap: Basemap
  /** The tile address for `custom`, with {z} {x} {y}. */
  tileUrl?: string
}

export const EMPTY_CONFIG: GpsConfig = { tracks: [], basemap: 'osm' }

export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

/** Track colours, in the order tracks take them: distinct on both a street
 *  map and satellite imagery. */
export const TRACK_COLORS = ['#e6194b', '#1f78ff', '#f58231', '#911eb4', '#00a6a6', '#c2185b', '#7a5c00', '#3cb44b']

/** One position a second is kept. A GoPro logs 10–18 a second, which for a
 *  camera carried on foot only makes the document larger. */
export const MIN_FIX_GAP_SEC = 1

/** Fixes at least `minGap` seconds apart, as a track's three lists. */
export function thinFixes(fixes: readonly GpsFix[], minGap = MIN_FIX_GAP_SEC): Pick<GpsTrack, 't' | 'lat' | 'lon'> {
  const t: number[] = [], lat: number[] = [], lon: number[] = []
  let last = -Infinity
  for (const fix of [...fixes].sort((a, b) => a.t - b.t)) {
    if (fix.t - last < minGap) continue
    last = fix.t
    t.push(Math.round(fix.t * 100) / 100)
    lat.push(Math.round(fix.lat * 1e7) / 1e7)
    lon.push(Math.round(fix.lon * 1e7) / 1e7)
  }
  return { t, lat, lon }
}

/** The document time of the track's time 0: the start of its video (when it
 *  is tied to one that is loaded) plus its own offset. */
export function trackOrigin(track: Pick<GpsTrack, 'mediaKey' | 'offset'>, mediaOffset: (mediaKey: string) => number | undefined): number {
  return (track.mediaKey === undefined ? 0 : mediaOffset(track.mediaKey) ?? 0) + track.offset
}

/** The last index whose time is at or before `time`; -1 before the first. */
function indexAt(times: readonly number[], time: number): number {
  let lo = 0, hi = times.length - 1, found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (times[mid]! <= time) { found = mid; lo = mid + 1 } else hi = mid - 1
  }
  return found
}

/** How long a gap between two fixes is still drawn through. Past it the
 *  receiver had lost its lock and where it was is not known. */
export const MAX_BRIDGED_GAP_SEC = 10

/** Where the track is at `time` (seconds on the track's own clock), between
 *  the fixes either side; null before its first fix, after its last, and
 *  inside a gap in reception. */
export function positionAt(track: Pick<GpsTrack, 't' | 'lat' | 'lon'>, time: number): { lat: number; lon: number } | null {
  const i = indexAt(track.t, time)
  if (i < 0 || track.t.length === 0) return null
  const t0 = track.t[i]!
  if (i === track.t.length - 1) return time - t0 <= MIN_FIX_GAP_SEC ? { lat: track.lat[i]!, lon: track.lon[i]! } : null
  const t1 = track.t[i + 1]!
  if (t1 - t0 > MAX_BRIDGED_GAP_SEC) return time - t0 <= MIN_FIX_GAP_SEC ? { lat: track.lat[i]!, lon: track.lon[i]! } : null
  const f = t1 === t0 ? 0 : (time - t0) / (t1 - t0)
  return {
    lat: track.lat[i]! + (track.lat[i + 1]! - track.lat[i]!) * f,
    lon: track.lon[i]! + (track.lon[i + 1]! - track.lon[i]!) * f,
  }
}

/** The stretches of the track with unbroken reception, as index ranges
 *  `[from, to]` — what is drawn as one line each. */
export function segmentsOf(track: Pick<GpsTrack, 't'>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let from = 0
  for (let i = 1; i <= track.t.length; i++) {
    if (i === track.t.length || track.t[i]! - track.t[i - 1]! > MAX_BRIDGED_GAP_SEC) {
      if (i - 1 >= from && track.t.length > 0) out.push([from, i - 1])
      from = i
    }
  }
  return out
}

const EARTH_RADIUS_M = 6_371_008.8

/** Great-circle distance in metres. */
export function metresBetween(latA: number, lonA: number, latB: number, lonB: number): number {
  const rad = Math.PI / 180
  const dLat = (latB - latA) * rad, dLon = (lonB - lonA) * rad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(latA * rad) * Math.cos(latB * rad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** The distance covered, in metres, not counting across gaps in reception. */
export function trackLength(track: Pick<GpsTrack, 't' | 'lat' | 'lon'>): number {
  let metres = 0
  for (const [from, to] of segmentsOf(track)) {
    for (let i = from + 1; i <= to; i++) metres += metresBetween(track.lat[i - 1]!, track.lon[i - 1]!, track.lat[i]!, track.lon[i]!)
  }
  return metres
}

/** The index of the track's point nearest a place; -1 for an empty track. */
export function nearestIndex(track: Pick<GpsTrack, 'lat' | 'lon'>, lat: number, lon: number): number {
  let best = -1, bestMetres = Infinity
  for (let i = 0; i < track.lat.length; i++) {
    const metres = metresBetween(lat, lon, track.lat[i]!, track.lon[i]!)
    if (metres < bestMetres) { bestMetres = metres; best = i }
  }
  return best
}
