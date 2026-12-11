// GPS out of a GoPro recording.
//
// A GoPro writes its sensors into the video file itself, as a "gpmd" track
// of GPMF data (https://github.com/gopro/gpmf-parser) beside the picture and
// sound: about one sample a second, each holding that second's GPS fixes.
// This reads only that track — the file's index, then the telemetry samples
// — so a recording of several gigabytes is never loaded whole.
//
// Two layouts exist: GPS5 (HERO5–HERO11: position and speed, with the fix
// quality and the clock stated once per sample) and GPS9 (HERO11 on: each
// fix carries its own quality and time).

/** A file read a range at a time. */
export interface ByteSource {
  byteLength(): Promise<number>
  bytes(start: number, end: number): Promise<ArrayBuffer>
}

/** One GPS position. */
export interface GpsFix {
  /** Seconds from the start of the recording. */
  t: number
  /** Degrees, WGS84. */
  lat: number
  lon: number
  /** Metres above the ellipsoid. */
  alt: number
}

export interface GoProGps {
  /** Fixes with a satellite lock, in time order. */
  fixes: GpsFix[]
  /** The UTC time (ms since 1970) of the recording's start, by the GPS
   *  clock; null when no fix said. */
  startUtcMs: number | null
  /** Fixes left out because the camera had no lock or a poor one. */
  rejected: number
}

/** A fix is kept with at least a 2D lock and a dilution of precision under
 *  this (GoPro's own "good" is under 5; a walk under trees rarely gets it,
 *  and a rough position still says where the camera was). */
const MAX_DOP = 10

// ── MP4 ─────────────────────────────────────────────────────────────────────

interface Box { type: string; start: number; end: number }

function fourCC(view: DataView, at: number): string {
  return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3))
}

/** The boxes directly inside `[from, to)` of `view`, by payload range. */
function boxesIn(view: DataView, from: number, to: number): Box[] {
  const out: Box[] = []
  let at = from
  while (at + 8 <= to) {
    let size = view.getUint32(at)
    let header = 8
    if (size === 1) { size = Number(view.getBigUint64(at + 8)); header = 16 }
    else if (size === 0) size = to - at
    if (size < header || at + size > to) break
    out.push({ type: fourCC(view, at + 4), start: at + header, end: at + size })
    at += size
  }
  return out
}

function child(view: DataView, parent: Box, type: string): Box | undefined {
  return boxesIn(view, parent.start, parent.end).find(b => b.type === type)
}

/** The file's `moov` box (its index), wherever in the file it is. */
async function readMoov(src: ByteSource): Promise<DataView | null> {
  const total = await src.byteLength()
  let at = 0
  while (at + 8 <= total) {
    const head = new DataView(await src.bytes(at, Math.min(at + 16, total)))
    let size = head.getUint32(0)
    if (size === 1 && head.byteLength >= 16) size = Number(head.getBigUint64(8))
    else if (size === 0) size = total - at
    if (size < 8) return null
    if (fourCC(head, 4) === 'moov') return new DataView(await src.bytes(at, Math.min(at + size, total)))
    at += size
  }
  return null
}

interface TelemetrySample { offset: number; size: number; start: number; duration: number }

/** Where the telemetry track's samples are in the file, and when. */
function telemetrySamples(moov: DataView): TelemetrySample[] | null {
  const root = boxesIn(moov, 0, moov.byteLength)[0]
  if (!root) return null
  for (const trak of boxesIn(moov, root.start, root.end).filter(b => b.type === 'trak')) {
    const mdia = child(moov, trak, 'mdia')
    const mdhd = mdia && child(moov, mdia, 'mdhd')
    const minf = mdia && child(moov, mdia, 'minf')
    const stbl = minf && child(moov, minf, 'stbl')
    const stsd = stbl && child(moov, stbl, 'stsd')
    if (!mdhd || !stbl || !stsd || stsd.end - stsd.start < 16 || fourCC(moov, stsd.start + 12) !== 'gpmd') continue
    const timescale = moov.getUint32(mdhd.start + (moov.getUint8(mdhd.start) === 1 ? 20 : 12))
    const stts = child(moov, stbl, 'stts'), stsc = child(moov, stbl, 'stsc'), stsz = child(moov, stbl, 'stsz')
    const stco = child(moov, stbl, 'stco'), co64 = child(moov, stbl, 'co64')
    if (!stts || !stsc || !stsz || !(stco ?? co64) || timescale === 0) return null

    const uniformSize = moov.getUint32(stsz.start + 4)
    const count = moov.getUint32(stsz.start + 8)
    const sizeOf = (i: number): number => uniformSize || moov.getUint32(stsz.start + 12 + i * 4)

    const chunkBox = (stco ?? co64)!
    const chunkCount = moov.getUint32(chunkBox.start + 4)
    const chunkOffset = (i: number): number => stco
      ? moov.getUint32(chunkBox.start + 8 + i * 4)
      : Number(moov.getBigUint64(chunkBox.start + 8 + i * 8))

    // Sample-to-chunk runs: from chunk `first` (1-based) on, each chunk
    // holds `perChunk` samples, until the next run begins.
    const runs: Array<{ first: number; perChunk: number }> = []
    for (let i = 0, n = moov.getUint32(stsc.start + 4); i < n; i++) {
      runs.push({ first: moov.getUint32(stsc.start + 8 + i * 12), perChunk: moov.getUint32(stsc.start + 12 + i * 12) })
    }

    const samples: TelemetrySample[] = []
    let sample = 0
    for (let chunk = 0, run = 0; chunk < chunkCount && sample < count; chunk++) {
      while (run + 1 < runs.length && runs[run + 1]!.first <= chunk + 1) run++
      let offset = chunkOffset(chunk)
      for (let k = 0; k < (runs[run]?.perChunk ?? 1) && sample < count; k++, sample++) {
        samples.push({ offset, size: sizeOf(sample), start: 0, duration: 0 })
        offset += sizeOf(sample)
      }
    }

    // Time-to-sample runs: `n` samples of `delta` ticks each.
    let index = 0, ticks = 0
    for (let i = 0, n = moov.getUint32(stts.start + 4); i < n; i++) {
      const repeat = moov.getUint32(stts.start + 8 + i * 8)
      const delta = moov.getUint32(stts.start + 12 + i * 8)
      for (let k = 0; k < repeat && index < samples.length; k++, index++) {
        samples[index]!.start = ticks / timescale
        samples[index]!.duration = delta / timescale
        ticks += delta
      }
    }
    return samples
  }
  return null
}

// ── GPMF ────────────────────────────────────────────────────────────────────

interface Klv { key: string; type: string; size: number; repeat: number; at: number; end: number }

/** The key-length-value items in `[from, to)`: a four-character key, a type
 *  character, the size of one element, how many there are, then the data,
 *  padded to four bytes. */
function klvIn(view: DataView, from: number, to: number): Klv[] {
  const out: Klv[] = []
  let at = from
  while (at + 8 <= to) {
    const size = view.getUint8(at + 5)
    const repeat = view.getUint16(at + 6)
    const length = size * repeat
    const key = fourCC(view, at)
    if (key === '\0\0\0\0' || at + 8 + length > to) break
    out.push({ key, type: String.fromCharCode(view.getUint8(at + 4)), size, repeat, at: at + 8, end: at + 8 + length })
    at += 8 + ((length + 3) & ~3)
  }
  return out
}

const TYPE_SIZE: Record<string, number> = { b: 1, B: 1, s: 2, S: 2, l: 4, L: 4, f: 4, d: 8, j: 8, J: 8 }

function readNumber(view: DataView, at: number, type: string): number {
  switch (type) {
    case 'b': return view.getInt8(at)
    case 'B': return view.getUint8(at)
    case 's': return view.getInt16(at)
    case 'S': return view.getUint16(at)
    case 'l': return view.getInt32(at)
    case 'L': return view.getUint32(at)
    case 'f': return view.getFloat32(at)
    case 'd': return view.getFloat64(at)
    case 'j': return Number(view.getBigInt64(at))
    case 'J': return Number(view.getBigUint64(at))
    default: return Number.NaN
  }
}

/** Every number in an item, read by its own type. */
function numbersOf(view: DataView, item: Klv): number[] {
  const width = TYPE_SIZE[item.type]
  if (!width) return []
  const out: number[] = []
  for (let at = item.at; at + width <= item.end; at += width) out.push(readNumber(view, at, item.type))
  return out
}

function textOf(view: DataView, item: Klv): string {
  let s = ''
  for (let at = item.at; at < item.end; at++) {
    const c = view.getUint8(at)
    if (c !== 0) s += String.fromCharCode(c)
  }
  return s
}

/** "yymmddhhmmss.sss" (UTC), as GPS5 streams state the time. */
function parseGpsu(text: string): number | null {
  const m = /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d(?:\.\d+)?)/.exec(text)
  if (!m) return null
  const seconds = Number(m[6])
  return Date.UTC(2000 + Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Math.floor(seconds), Math.round((seconds % 1) * 1000))
}

const GPS9_EPOCH_MS = Date.UTC(2000, 0, 1)

interface TimedFix extends GpsFix { utcMs: number | null }

/** What is read from the telemetry. A HERO11 writes its fixes twice, in
 *  both layouts; the newer one is used where it exists. */
interface Reading { gps5: TimedFix[]; gps9: TimedFix[]; rejected: number }

function resultOf(reading: Reading): GoProGps {
  const fixes = (reading.gps9.length > 0 ? reading.gps9 : reading.gps5).sort((a, b) => a.t - b.t)
  const timed = fixes.find(f => f.utcMs !== null)
  return {
    fixes: fixes.map(({ t, lat, lon, alt }) => ({ t, lat, lon, alt })),
    startUtcMs: timed ? Math.round(timed.utcMs! - timed.t * 1000) : null,
    rejected: reading.rejected,
  }
}

/** The fixes in one telemetry sample, timed evenly across the sample. */
function fixesInSample(view: DataView, sample: TelemetrySample, out: Reading): void {
  const visit = (from: number, to: number): void => {
    for (const item of klvIn(view, from, to)) {
      if (item.type !== '\0') continue
      if (item.key !== 'STRM') { visit(item.at, item.end); continue }
      const stream = klvIn(view, item.at, item.end)
      const find = (key: string): Klv | undefined => stream.find(k => k.key === key)
      const scale = find('SCAL')
      const scales = scale ? numbersOf(view, scale) : []
      const scaled = (raw: number, i: number): number => raw / (scales[i] ?? scales[0] ?? 1)
      const at = (i: number, n: number): number => sample.start + (i / n) * sample.duration

      const gps5 = find('GPS5')
      if (gps5 && gps5.size >= 20) {
        const fix = find('GPSF'), precision = find('GPSP'), clock = find('GPSU')
        const locked = (fix ? numbersOf(view, fix)[0] ?? 0 : 0) >= 2
        const dop = precision ? (numbersOf(view, precision)[0] ?? 9999) / 100 : 99
        const utcMs = clock ? parseGpsu(textOf(view, clock)) : null
        for (let i = 0; i < gps5.repeat; i++) {
          const p = gps5.at + i * gps5.size
          const lat = scaled(view.getInt32(p), 0), lon = scaled(view.getInt32(p + 4), 1)
          if (!locked || dop > MAX_DOP || (lat === 0 && lon === 0)) { out.rejected++; continue }
          const t = at(i, gps5.repeat)
          out.gps5.push({ t, lat, lon, alt: scaled(view.getInt32(p + 8), 2), utcMs: utcMs === null ? null : utcMs + (t - sample.start) * 1000 })
        }
      }

      const gps9 = find('GPS9')
      if (gps9) {
        // GPS9 is a structure whose layout the stream states in TYPE:
        // lat, lon, alt, 2D speed, 3D speed, days since 2000, seconds
        // since midnight, DOP, fix.
        const layout = find('TYPE')
        const types = Array.from(layout ? textOf(view, layout) : 'lllllllSS')
        for (let i = 0; i < gps9.repeat; i++) {
          let p = gps9.at + i * gps9.size
          const v = types.map((type, field) => {
            const value = scaled(readNumber(view, p, type), field)
            p += TYPE_SIZE[type] ?? 0
            return value
          })
          const [lat = 0, lon = 0, alt = 0, , , days = 0, seconds = 0, dop = 99, fix = 0] = v
          if (fix < 2 || dop > MAX_DOP || (lat === 0 && lon === 0)) { out.rejected++; continue }
          out.gps9.push({ t: at(i, gps9.repeat), lat, lon, alt, utcMs: GPS9_EPOCH_MS + days * 86_400_000 + seconds * 1000 })
        }
      }
    }
  }
  visit(0, view.byteLength)
}

/** Raw GPMF data (one telemetry sample, or a `.raw` dump of many) as fixes
 *  spread over `[start, start + duration)`. */
export function parseGpmf(data: ArrayBuffer, start = 0, duration = 1): GoProGps {
  const reading: Reading = { gps5: [], gps9: [], rejected: 0 }
  fixesInSample(new DataView(data), { offset: 0, size: data.byteLength, start, duration }, reading)
  return resultOf(reading)
}

/** The GPS track of a GoPro recording; null when the file has no GoPro
 *  telemetry at all (another camera, or a re-encode that dropped it). */
export async function readGoProGps(src: ByteSource, onProgress?: (fraction: number) => void): Promise<GoProGps | null> {
  const moov = await readMoov(src)
  const samples = moov && telemetrySamples(moov)
  if (!samples) return null
  const reading: Reading = { gps5: [], gps9: [], rejected: 0 }
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!
    fixesInSample(new DataView(await src.bytes(s.offset, s.offset + s.size)), s, reading)
    if (i % 64 === 0) onProgress?.(i / samples.length)
  }
  onProgress?.(1)
  return resultOf(reading)
}
