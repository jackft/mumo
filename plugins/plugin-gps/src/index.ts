// GPS tracks beside the video.
//
// A track is where a receiver was over time — in practice, where the person
// carrying the camera was. It comes out of a GoPro recording (the camera
// writes its GPS into the video file) or from a CSV exported with another
// tool, and is kept in the document, thinned to a position a second, so the
// map is there without the video and for collaborators who do not have it.
//
// Time: a track tied to a video is on that video's clock and moves with it
// on the timeline; a GoPro's own GPS needs no correction. A CSV with clock
// times only starts at the video's start until its offset is set.

import { PLUGIN_API_VERSION } from '@mumo/plugin-api'
import type { LinkedMedia, MumoPlugin, PluginContext } from '@mumo/plugin-api'
import { parseGpsCsv } from './csv.js'
import { readGoProGps } from './gpmf.js'
import { createMapView } from './map.js'
import type { MapView } from './map.js'
import { renderGpsPanel } from './panel.js'
import type { Basemap, GpsConfig, GpsTrack } from './track.js'
import { EMPTY_CONFIG, TRACK_COLORS, thinFixes, trackOrigin } from './track.js'

export { parseGpsCsv } from './csv.js'
export { parseGpmf, readGoProGps } from './gpmf.js'
export type { GpsConfig, GpsTrack } from './track.js'

export const GPS_PLUGIN_ID = 'mumo.gps'

export interface GpsPluginOptions {
  /** Ask the user for a CSV file; null when they cancel. Default: the
   *  browser's file chooser. */
  pickCsv?: () => Promise<{ name: string; text: string } | null>
}

function pickCsvInBrowser(): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.csv,.tsv,.txt,text/csv'
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) { resolve(null); return }
      void file.text().then(text => { resolve({ name: file.name, text }) })
    }
    input.oncancel = () => { resolve(null) }
    input.click()
  })
}

/** A file's name without folders or its last extension. */
const stem = (name: string): string => (name.split(/[\\/]/).pop() ?? name).replace(/\.[^.]+$/, '')

export function gpsPlugin(options: GpsPluginOptions = {}): MumoPlugin {
  return {
    id: GPS_PLUGIN_ID,
    apiVersion: PLUGIN_API_VERSION,
    name: 'GPS tracks',
    version: '0.1.0',
    activate(ctx: PluginContext) {
      const config = (): GpsConfig => ctx.config.get<GpsConfig>() ?? EMPTY_CONFIG
      const save = (next: GpsConfig): void => { ctx.config.set(next) }
      const videos = (): LinkedMedia[] => ctx.media.list().filter(m => m.kind === 'video')
      const mediaOffset = (key: string): number | undefined => ctx.media.list().find(m => m.key === key)?.offsetSeconds

      // What the tab says about the last read or import. Not part of the
      // document: it is about this sitting.
      let status = { text: '', error: false, busy: false }
      /** The tab is offered once there is something in it: a track, or a
       *  read or import the user asked for (which may have found nothing). */
      let asked = false
      const panels = new Set<() => void>()
      const say = (text: string, error = false, busy = false): void => {
        status = { text, error, busy }
        for (const redraw of panels) redraw()
      }

      const nextColor = (tracks: readonly GpsTrack[]): string =>
        TRACK_COLORS.find(c => !tracks.some(t => t.color === c)) ?? TRACK_COLORS[tracks.length % TRACK_COLORS.length]!
      const newId = (): string => `gps-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

      function open(): void {
        asked = true
        ctx.ui.refresh()
        ctx.ui.showToolPanel('gps')
      }

      async function readVideos(): Promise<void> {
        open()
        const found: string[] = [], without: string[] = [], failed: string[] = []
        for (const video of videos()) {
          say(`Reading GPS from ${video.name}…`, false, true)
          try {
            const gps = await readGoProGps(video, (fraction) => { say(`Reading GPS from ${video.name}… ${Math.round(fraction * 100)}%`, false, true) })
            if (!gps) { without.push(`${video.name}: no GoPro telemetry in the file`); continue }
            if (gps.fixes.length === 0) { without.push(`${video.name}: GPS was recording but never had a satellite lock`); continue }
            // Reading a video again replaces what was read from it before,
            // keeping the name and colour the user gave it.
            const tracks = config().tracks
            const previous = tracks.find(t => t.source === 'gopro' && t.mediaKey === video.key)
            const track: GpsTrack = {
              id: previous?.id ?? newId(),
              name: previous?.name ?? stem(video.name),
              color: previous?.color ?? nextColor(tracks),
              source: 'gopro',
              mediaKey: video.key,
              offset: previous?.offset ?? 0,
              ...(gps.startUtcMs === null ? {} : { startUtcMs: gps.startUtcMs }),
              ...thinFixes(gps.fixes),
            }
            save({ ...config(), tracks: previous ? tracks.map(t => t === previous ? track : t) : [...tracks, track] })
            found.push(`${video.name}: ${track.t.length.toLocaleString()} points${gps.rejected > 0 ? ` (${gps.rejected.toLocaleString()} fixes without a lock left out)` : ''}`)
          } catch (err) {
            failed.push(`${video.name}: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
        say([...found, ...without, ...failed].join('\n') || 'No video is linked.', failed.length > 0 || found.length === 0)
      }

      async function importCsv(): Promise<void> {
        open()
        const picked = await (options.pickCsv ?? pickCsvInBrowser)()
        if (!picked) return
        try {
          const csv = parseGpsCsv(picked.text)
          const tracks = config().tracks
          // The video the file was exported from, by name ("GX010012.csv",
          // "GX010012-gps.csv" beside "GX010012.MP4"); else the first.
          const name = stem(picked.name)
          const all = videos()
          const video = all.find(v => name.toLowerCase().startsWith(stem(v.name).toLowerCase())) ?? all[0]
          // A file with clock times, beside a track of the same video whose
          // clock is known, is placed by the clocks.
          const reference = video && tracks.find(t => t.mediaKey === video.key && t.startUtcMs !== undefined)
          const offset = csv.timeBase === 'first-row' && csv.startUtcMs !== null && reference?.startUtcMs !== undefined
            ? Math.round((csv.startUtcMs - reference.startUtcMs) / 10) / 100 + reference.offset
            : 0
          const track: GpsTrack = {
            id: newId(),
            name,
            color: nextColor(tracks),
            source: 'csv',
            ...(video ? { mediaKey: video.key } : {}),
            offset,
            ...(csv.startUtcMs === null ? {} : { startUtcMs: csv.startUtcMs }),
            ...thinFixes(csv.fixes),
          }
          save({ ...config(), tracks: [...tracks, track] })
          const placed = csv.timeBase === 'recording'
            ? `Its times count from the start of the recording${video ? `, so it runs with ${video.name}` : ''}.`
            : offset !== 0
              ? `It has clock times; it was placed against ${video?.name ?? 'the video'} by the GPS clock (offset ${offset} s).`
              : `It has clock times only, so its first row was put at the start of ${video?.name ?? 'the document'}: set its offset if the recording started earlier or later.`
          say(`${picked.name}: ${track.t.length.toLocaleString()} points${csv.skipped > 0 ? ` (${csv.skipped.toLocaleString()} rows without a position or time left out)` : ''}. ${placed}`)
        } catch (err) {
          say(`${picked.name}: ${err instanceof Error ? err.message : String(err)}`, true)
        }
      }

      const patchTracks = (change: (tracks: GpsTrack[]) => GpsTrack[]): void => { save({ ...config(), tracks: change(config().tracks) }) }

      ctx.ui.registerToolPanel({
        id: 'gps',
        title: 'GPS',
        when: () => asked || config().tracks.length > 0,
        mount(el) {
          const redraw = (): void => {
            renderGpsPanel(el, {
              config,
              media: () => ctx.media.list(),
              status: () => status,
              readVideos: () => { void readVideos() },
              importCsv: () => { void importCsv() },
              patchTrack: (id, patch) => {
                patchTracks(tracks => tracks.map((t) => {
                  if (t.id !== id) return t
                  const { mediaKey, ...rest } = patch
                  const next: GpsTrack = { ...t, ...rest }
                  if (mediaKey === null) delete next.mediaKey
                  else if (mediaKey !== undefined) next.mediaKey = mediaKey
                  return next
                }))
              },
              removeTrack: (id) => { patchTracks(tracks => tracks.filter(t => t.id !== id)) },
              setBasemap: (basemap: Basemap, tileUrl) => {
                const { tileUrl: _old, ...rest } = config()
                save({ ...rest, basemap, ...(tileUrl ? { tileUrl } : {}) })
              },
              seekToTrack: (id) => {
                const track = config().tracks.find(t => t.id === id)
                if (track) ctx.time.seek(Math.max(0, trackOrigin(track, mediaOffset) + (track.t[0] ?? 0)))
              },
            })
          }
          panels.add(redraw)
          const offChange = ctx.onChange(redraw)
          const offMedia = ctx.media.onChange(redraw)
          redraw()
          return () => { panels.delete(redraw); offChange(); offMedia() }
        },
      })

      // One map per place the panel is mounted; a map whose element has
      // left the page is taken down the next time any is drawn.
      const maps = new Map<HTMLElement, MapView>()
      ctx.ui.registerDisplayPanel({
        id: 'map',
        title: 'Map',
        placement: 'media',
        interactive: true,
        when: () => config().tracks.length > 0,
        render(el, atSeconds) {
          for (const [mounted, view] of maps) {
            if (mounted !== el && !mounted.isConnected) { view.destroy(); maps.delete(mounted) }
          }
          let view = maps.get(el)
          if (!view) {
            view = createMapView(el, (seconds) => { ctx.time.seek(seconds) })
            maps.set(el, view)
          }
          const { tracks, basemap, tileUrl } = config()
          view.update({ tracks: tracks.map(track => ({ track, origin: trackOrigin(track, mediaOffset) })), basemap, tileUrl }, atSeconds)
        },
      })
      // A video moved on the timeline moves its tracks: draw again.
      ctx.media.onChange(() => { ctx.ui.refresh() })

      ctx.commands.register({
        id: 'gps:readVideos', title: 'Read GPS from linked videos', menu: 'file',
        enabled: () => videos().length > 0 && !status.busy,
        run: () => { void readVideos() },
      })
      ctx.commands.register({
        id: 'gps:importCsv', title: 'Import GPS track (.csv)…', menu: 'file',
        enabled: () => !status.busy,
        run: () => { void importCsv() },
      })

      return () => {
        for (const view of maps.values()) view.destroy()
        maps.clear()
      }
    },
  }
}
