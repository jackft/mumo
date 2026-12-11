// The GoPro reader, on files built here to the published layouts. (It was
// also checked against GoPro's own sample recordings and the
// gopro-telemetry library; those files are too large to keep with the tests.)
import { describe, it, expect } from 'vitest'
import { parseGpmf, readGoProGps } from '../src/gpmf.js'

const bytes = (...parts: Array<Uint8Array | number[]>): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const ascii = (s: string): Uint8Array => Uint8Array.from(s, c => c.charCodeAt(0))
const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255]
const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const i32 = (n: number): number[] => u32(n >>> 0)

/** A GPMF item: key, type, element size, count, data padded to four bytes. */
function klv(key: string, type: string, size: number, repeat: number, data: Uint8Array | number[]): Uint8Array {
  const padded = new Uint8Array((data.length + 3) & ~3)
  padded.set(data)
  return bytes(ascii(key), [type.charCodeAt(0), size], u16(repeat), padded)
}
const nest = (key: string, ...items: Uint8Array[]): Uint8Array => {
  const body = bytes(...items)
  return klv(key, '\0', 1, body.length, body)
}

/** One telemetry sample in the GPS5 layout. */
function gps5Sample(clock: string, fixes: Array<[lat: number, lon: number, alt: number]>, fix = 3, dop = 150): Uint8Array {
  return nest('DEVC', nest('STRM',
    klv('GPSF', 'L', 4, 1, u32(fix)),
    klv('GPSU', 'U', 16, 1, ascii(clock)),
    klv('GPSP', 'S', 2, 1, u16(dop)),
    klv('SCAL', 'l', 4, 5, [...i32(1e7), ...i32(1e7), ...i32(1000), ...i32(1000), ...i32(100)]),
    klv('GPS5', 'l', 20, fixes.length, fixes.flatMap(([lat, lon, alt]) => [...i32(Math.round(lat * 1e7)), ...i32(Math.round(lon * 1e7)), ...i32(alt * 1000), ...i32(0), ...i32(0)])),
  ))
}

const box = (type: string, ...payload: Array<Uint8Array | number[]>): Uint8Array => {
  const body = bytes(...payload)
  return bytes(u32(body.length + 8), ascii(type), body)
}
const full = (type: string, ...payload: Array<Uint8Array | number[]>): Uint8Array => box(type, [0, 0, 0, 0], ...payload)

/** An MP4 whose only track is telemetry: the samples first (as a camera
 *  writes them), the index after. One sample a second. */
function mp4(samples: Uint8Array[], handler = 'gpmd'): ArrayBuffer {
  const mdat = box('mdat', ...samples)
  const offsets: number[] = []
  let at = 8 + 8   // after ftyp, inside mdat
  for (const s of samples) { offsets.push(at); at += s.length }
  const stbl = box('stbl',
    full('stsd', u32(1), u32(16), ascii(handler), [0, 0, 0, 0, 0, 0, 0, 1]),
    full('stts', u32(1), u32(samples.length), u32(1000)),
    full('stsc', u32(1), u32(1), u32(1), u32(1)),
    full('stsz', u32(0), u32(samples.length), ...samples.map(s => u32(s.length))),
    full('stco', u32(samples.length), ...offsets.map(u32)),
  )
  const trak = box('trak', box('mdia',
    full('mdhd', u32(0), u32(0), u32(1000), u32(samples.length * 1000), [0, 0, 0, 0]),
    box('minf', stbl),
  ))
  const file = bytes(box('ftyp'), mdat, box('moov', trak))
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
}

function source(data: ArrayBuffer) {
  const reads: Array<[number, number]> = []
  return {
    reads,
    byteLength: () => Promise.resolve(data.byteLength),
    bytes: (start: number, end: number) => { reads.push([start, end]); return Promise.resolve(data.slice(start, end)) },
  }
}

describe('readGoProGps', () => {
  it('reads the fixes of each telemetry sample, timed across that sample', async () => {
    const file = mp4([
      gps5Sample('240501100000.000', [[-1.2345678, 36.8, 1700], [-1.2345, 36.8001, 1701]]),
      gps5Sample('240501100001.000', [[-1.2344, 36.8002, 1702], [-1.2343, 36.8003, 1703]]),
    ])
    const gps = await readGoProGps(source(file))
    expect(gps?.fixes).toEqual([
      { t: 0, lat: -1.2345678, lon: 36.8, alt: 1700 },
      { t: 0.5, lat: -1.2345, lon: 36.8001, alt: 1701 },
      { t: 1, lat: -1.2344, lon: 36.8002, alt: 1702 },
      { t: 1.5, lat: -1.2343, lon: 36.8003, alt: 1703 },
    ])
    expect(new Date(gps!.startUtcMs!).toISOString()).toBe('2024-05-01T10:00:00.000Z')
    expect(gps?.rejected).toBe(0)
  })

  it('reads only the index and the telemetry, not the whole file', async () => {
    const sample = gps5Sample('240501100000.000', [[1, 2, 3]])
    const file = mp4([sample])
    const src = source(file)
    await readGoProGps(src)
    // Box headers, the index, then exactly the one sample.
    expect(src.reads.at(-1)).toEqual([16, 16 + sample.length])
    expect(src.reads.filter(([start, end]) => end - start > 16).length).toBe(2)
  })

  it('leaves out fixes taken without a satellite lock, and counts them', async () => {
    const file = mp4([
      gps5Sample('240501100000.000', [[5, 5, 0], [5, 5, 0]], 0),          // no lock
      gps5Sample('240501100001.000', [[5, 5, 0]], 3, 2500),               // lock, but DOP 25
      gps5Sample('240501100002.000', [[-1.5, 36.5, 0]]),
    ])
    const gps = await readGoProGps(source(file))
    expect(gps?.fixes.map(f => [f.t, f.lat])).toEqual([[2, -1.5]])
    expect(gps?.rejected).toBe(3)
    // The clock is still that of the recording's start, two seconds earlier.
    expect(new Date(gps!.startUtcMs!).toISOString()).toBe('2024-05-01T10:00:00.000Z')
  })

  it('answers null for a video with no GoPro telemetry track', async () => {
    expect(await readGoProGps(source(mp4([gps5Sample('240501100000.000', [[1, 2, 3]])], 'mp4a')))).toBeNull()
    expect(await readGoProGps(source(new Uint8Array(64).buffer))).toBeNull()
  })
})

describe('parseGpmf', () => {
  it('reads the newer GPS9 layout, where each fix has its own time and quality, and prefers it', () => {
    // 2024-05-01 is 8887 days after 2000-01-01; 10:00:00 is 36000 s.
    const fix9 = (lat: number, lon: number, seconds: number, dop: number, fix: number): number[] => [
      ...i32(Math.round(lat * 1e7)), ...i32(Math.round(lon * 1e7)), ...i32(1_700_000), ...i32(0), ...i32(0),
      ...i32(8887), ...i32(seconds * 1000), ...u16(dop), ...u16(fix),
    ]
    const sample = nest('DEVC',
      nest('STRM',
        klv('TYPE', 'c', 1, 9, ascii('lllllllSS')),
        klv('SCAL', 'l', 4, 9, [1e7, 1e7, 1000, 1000, 100, 1, 1000, 100, 1].flatMap(i32)),
        klv('GPS9', '?', 32, 3, [...fix9(-1.25, 36.75, 36000, 120, 3), ...fix9(-1.26, 36.76, 36000.5, 120, 3), ...fix9(9, 9, 36001, 120, 0)]),
      ),
      // The same camera's older stream: ignored when GPS9 is there.
      nest('STRM',
        klv('GPSF', 'L', 4, 1, u32(3)), klv('GPSP', 'S', 2, 1, u16(120)),
        klv('SCAL', 'l', 4, 5, [1e7, 1e7, 1000, 1000, 100].flatMap(i32)),
        klv('GPS5', 'l', 20, 1, [...i32(-12500000), ...i32(367500000), ...i32(0), ...i32(0), ...i32(0)]),
      ),
    )
    const gps = parseGpmf(sample.buffer.slice(sample.byteOffset, sample.byteOffset + sample.byteLength) as ArrayBuffer, 10, 3)
    expect(gps.fixes).toEqual([
      { t: 10, lat: -1.25, lon: 36.75, alt: 1700 },
      { t: 11, lat: -1.26, lon: 36.76, alt: 1700 },
    ])
    expect(gps.rejected).toBe(1)
    expect(new Date(gps.startUtcMs!).toISOString()).toBe('2024-05-01T09:59:50.000Z')
  })
})
