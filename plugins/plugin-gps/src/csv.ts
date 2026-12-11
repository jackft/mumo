// A GPS track out of a CSV file.
//
// People export GoPro GPS with different tools, and other receivers write
// their own layouts, so columns are found by name, not position:
//   · latitude and longitude, in degrees ("lat", "latitude",
//     "GPS (Lat.) [deg]", "location-lat", ...);
//   · time, either counted from the start of the recording ("cts" in
//     milliseconds, or a "time"/"seconds" column) or as a clock time
//     ("date", "timestamp", "datetime": ISO 8601, or seconds/milliseconds
//     since 1970).
// A file with both (GoPro Telemetry Extractor writes "cts" and "date") is
// timed from the recording's start, and its clock time is kept as well.

import type { GpsFix } from './gpmf.js'

export interface CsvTrack {
  /** Fixes timed from the file's own time 0, in time order. */
  fixes: GpsFix[]
  /** What time 0 is: the start of the recording the file was exported
   *  from, or — for a file with clock times only — its first row. */
  timeBase: 'recording' | 'first-row'
  /** UTC (ms since 1970) at time 0, when the file has clock times. */
  startUtcMs: number | null
  /** Rows left out: no position, or no time, that could be read. */
  skipped: number
}

/** One line of CSV as fields, with "quoted, fields" and "" for a quote. */
function splitLine(line: string, delimiter: string): string[] {
  const out: string[] = []
  let field = '', quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === delimiter) { out.push(field); field = '' }
    else field += c
  }
  out.push(field)
  return out.map(f => f.trim())
}

/** A header reduced to its letters and digits: "GPS (Lat.) [deg]" → "gpslatdeg". */
const plain = (header: string): string => header.toLowerCase().replace(/[^a-z0-9]/g, '')

const LAT = /^(gps|location|position|pos)?lat(itude)?(deg(rees?)?)?$/
const LON = /^(gps|location|position|pos)?(lon|lng|long|longitude)(deg(rees?)?)?$/
/** Time from the recording's start; the capture says the unit. */
const RELATIVE_MS = /^(cts|(time|t|elapsed)(ms|millis(econds)?))$/
const RELATIVE_S = /^(t|time|elapsed|seconds?|secs?|(time|t|elapsed)(s|secs?|seconds?))$/
const CLOCK = /^(date|datetime|timestamp|utc|utctime|gpstime|gpsdatetime|gpsdate|timeutc|dateutc|time)/

/** A clock time as ms since 1970: ISO 8601, exiftool's "2024:05:01
 *  10:00:00Z", or a count of seconds or milliseconds since 1970. */
function clockMs(text: string): number | null {
  if (text === '') return null
  const n = Number(text)
  if (Number.isFinite(n)) return n > 1e11 ? n : n > 1e8 ? n * 1000 : null
  const iso = text.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3').replace(/^(\d{4}-\d\d-\d\d) /, '$1T')
  // A time with no zone is read as UTC, which is what GPS reports.
  const ms = Date.parse(/(z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso : `${iso}Z`)
  return Number.isNaN(ms) ? null : ms
}

/** Read a track from CSV text. Throws, saying what is missing, when the
 *  file has no position or no time columns. */
export function parseGpsCsv(text: string): CsvTrack {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(line => line.trim() !== '')
  const head = lines[0] ?? ''
  const delimiter = [',', ';', '\t'].reduce((best, d) => head.split(d).length > head.split(best).length ? d : best)
  const headers = splitLine(head, delimiter).map(plain)
  const column = (pattern: RegExp): number => headers.findIndex(h => pattern.test(h))

  const latCol = column(LAT), lonCol = column(LON)
  if (latCol < 0 || lonCol < 0) throw new Error('no latitude and longitude columns found (looked for names like "lat"/"lon", "latitude"/"longitude", "GPS (Lat.) [deg]")')
  const relMsCol = column(RELATIVE_MS)
  // "time" holding numbers is seconds from the start; holding dates it is
  // a clock — told apart by the first data row.
  const first = splitLine(lines[1] ?? '', delimiter)
  const isNumber = (col: number): boolean => col >= 0 && first[col] !== '' && Number.isFinite(Number(first[col])) && Number(first[col]) < 1e8
  const relSCol = headers.findIndex((h, i) => RELATIVE_S.test(h) && isNumber(i))
  const clockCol = headers.findIndex((h, i) => CLOCK.test(h) && i !== relSCol && i !== relMsCol && !isNumber(i))
  if (relMsCol < 0 && relSCol < 0 && clockCol < 0) throw new Error('no time column found (looked for "cts", "time", "seconds", "date", "timestamp")')

  const rows: Array<{ rel: number | null; utc: number | null; lat: number; lon: number }> = []
  let skipped = 0
  for (const line of lines.slice(1)) {
    const cells = splitLine(line, delimiter)
    const lat = Number(cells[latCol] === '' ? NaN : cells[latCol]), lon = Number(cells[lonCol] === '' ? NaN : cells[lonCol])
    const relText = relMsCol >= 0 ? cells[relMsCol] : relSCol >= 0 ? cells[relSCol] : undefined
    const rel = relText === undefined || relText === '' || !Number.isFinite(Number(relText)) ? null : Number(relText) / (relMsCol >= 0 ? 1000 : 1)
    const utc = clockCol >= 0 ? clockMs(cells[clockCol] ?? '') : null
    const timed = relMsCol >= 0 || relSCol >= 0 ? rel !== null : utc !== null
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0) || !timed) { skipped++; continue }
    rows.push({ rel, utc, lat, lon })
  }
  if (rows.length === 0) throw new Error('no rows with a position and a time could be read')

  const relative = relMsCol >= 0 || relSCol >= 0
  const firstUtc = rows.reduce<number | null>((min, r) => r.utc === null ? min : min === null ? r.utc : Math.min(min, r.utc), null)
  const fixes = rows
    .map(r => ({ t: relative ? r.rel! : (r.utc! - firstUtc!) / 1000, lat: r.lat, lon: r.lon, alt: 0 }))
    .sort((a, b) => a.t - b.t)
  const clocked = rows.find(r => r.utc !== null)
  return {
    fixes,
    timeBase: relative ? 'recording' : 'first-row',
    startUtcMs: relative ? (clocked ? Math.round(clocked.utc! - clocked.rel! * 1000) : null) : firstUtc,
    skipped,
  }
}
