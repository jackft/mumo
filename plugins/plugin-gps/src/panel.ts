// The GPS tab: where tracks come from and how each sits on the timeline.

import type { LinkedMedia } from '@mumo/plugin-api'
import type { Basemap, GpsConfig, GpsTrack } from './track.js'
import { OSM_TILE_URL, trackLength } from './track.js'

/** What the tab shows and what it can ask for. */
export interface GpsPanelModel {
  config(): GpsConfig
  media(): LinkedMedia[]
  /** What the last read or import said, and whether one is running. */
  status(): { text: string; error: boolean; busy: boolean }
  readVideos(): void
  importCsv(): void
  patchTrack(id: string, patch: Partial<Pick<GpsTrack, 'name' | 'color' | 'offset'>> & { mediaKey?: string | null }): void
  removeTrack(id: string): void
  setBasemap(basemap: Basemap, tileUrl?: string): void
  /** Move the playhead to where a track starts. */
  seekToTrack(id: string): void
}

const STYLE_ID = 'mumo-gps-panel-style'
const PANEL_CSS = `
.gps-panel { padding: 8px 10px; font-size: var(--font-sm); color: var(--color-text-1); }
.gps-panel .gps-head {
  margin: 12px 0 4px; font-size: var(--font-2xs); font-weight: 600;
  text-transform: uppercase; letter-spacing: .05em; color: var(--color-text-muted);
}
.gps-panel .gps-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.gps-panel button, .gps-panel select, .gps-panel input { font: inherit; font-size: var(--font-xs); }
.gps-panel .gps-status { margin-top: 6px; font-size: var(--font-xs); color: var(--color-text-muted); white-space: pre-wrap; }
.gps-panel .gps-status.gps-error { color: var(--color-danger, #c0392b); }
.gps-panel .gps-track { padding: 6px 0; border-bottom: 1px solid var(--color-border); display: grid; gap: 4px; }
.gps-panel .gps-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.gps-panel .gps-name { flex: 1; min-width: 6em; }
.gps-panel .gps-color { width: 22px; height: 20px; padding: 0; border: 1px solid var(--color-border-strong); background: none; }
.gps-panel .gps-offset { width: 6.5em; }
.gps-panel .gps-meta, .gps-panel .gps-note { font-size: var(--font-2xs); color: var(--color-text-muted); }
.gps-panel .gps-url { flex: 1; min-width: 10em; }
.gps-panel label { display: inline-flex; gap: 4px; align-items: center; color: var(--color-text-muted); font-size: var(--font-2xs); }
`

type Attrs = Record<string, string | number | boolean | ((e: Event) => void)>

/** A DOM element: attributes (an `on…` one is a listener), then children. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (typeof value === 'function') el.addEventListener(key.slice(2), value)
    else if (typeof value === 'boolean') { if (value) el.setAttribute(key, '') }
    else if (key === 'class') el.className = String(value)
    else el.setAttribute(key, String(value))
  }
  el.append(...children)
  return el
}

const km = (metres: number): string => metres >= 1000 ? `${(metres / 1000).toFixed(2)} km` : `${Math.round(metres)} m`
const utc = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')} UTC`
const clock = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** Draw the tab into `el`, replacing what was there. */
export function renderGpsPanel(el: HTMLElement, model: GpsPanelModel): void {
  const doc = el.ownerDocument
  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement('style')
    style.id = STYLE_ID
    style.textContent = PANEL_CSS
    doc.head.appendChild(style)
  }
  const config = model.config()
  const media = model.media().filter(m => m.kind === 'video')
  const status = model.status()

  const tracks = config.tracks.map((track) => {
    // A track tied to a video that is not loaded keeps its tie; the menu
    // then lists that video by name so the tie is not lost by looking.
    const known = media.some(m => m.key === track.mediaKey)
    const video = h('select', {
      title: 'The video whose clock this track runs on. The track then moves with that video on the timeline.',
      onchange: (e) => { model.patchTrack(track.id, { mediaKey: (e.currentTarget as HTMLSelectElement).value || null }) },
    },
      h('option', { value: '' }, 'no video (document time)'),
      ...media.map(m => h('option', { value: m.key, selected: m.key === track.mediaKey }, m.name)),
      ...(track.mediaKey !== undefined && !known ? [h('option', { value: track.mediaKey, selected: true }, `${track.mediaKey.split(/[\\/]/).pop() ?? track.mediaKey} (not loaded)`)] : []),
    )
    const last = track.t.at(-1) ?? 0
    return h('div', { class: 'gps-track' },
      h('div', { class: 'gps-row' },
        h('input', { class: 'gps-color', type: 'color', value: track.color, title: 'Colour on the map', onchange: (e) => { model.patchTrack(track.id, { color: (e.currentTarget as HTMLInputElement).value }) } }),
        h('input', { class: 'gps-name', type: 'text', value: track.name, title: 'Who or what carried this GPS', onchange: (e) => { model.patchTrack(track.id, { name: (e.currentTarget as HTMLInputElement).value.trim() || track.name }) } }),
        h('button', { title: 'Move the playhead to where this track starts', onclick: () => { model.seekToTrack(track.id) } }, 'Go to'),
        h('button', { title: 'Remove this track from the document', onclick: () => { model.removeTrack(track.id) } }, 'Remove'),
      ),
      h('div', { class: 'gps-row' },
        h('label', {}, 'runs with', video),
        h('label', { title: 'Seconds added to the track’s times: positive moves it later on the timeline. For a GoPro’s own GPS this stays 0.' }, 'offset',
          h('input', { class: 'gps-offset', type: 'number', step: '0.1', value: track.offset, onchange: (e) => { const v = Number((e.currentTarget as HTMLInputElement).value); if (Number.isFinite(v)) model.patchTrack(track.id, { offset: v }) } }), 's'),
      ),
      h('div', { class: 'gps-meta' },
        `${track.source === 'gopro' ? 'GoPro' : 'CSV'} · ${track.t.length.toLocaleString()} points · ${km(trackLength(track))} · ${clock(last - (track.t[0] ?? 0))}`
        + (track.startUtcMs !== undefined ? ` · starts ${utc(track.startUtcMs + (track.t[0] ?? 0) * 1000)}` : '')),
    )
  })

  const basemap = h('select', { onchange: (e) => { model.setBasemap((e.currentTarget as HTMLSelectElement).value as Basemap, config.tileUrl) } },
    h('option', { value: 'osm', selected: config.basemap === 'osm' }, 'OpenStreetMap'),
    h('option', { value: 'custom', selected: config.basemap === 'custom' }, 'Other tiles…'),
    h('option', { value: 'none', selected: config.basemap === 'none' }, 'None (tracks only)'),
  )

  el.replaceChildren(h('div', { class: 'gps-panel' },
    h('div', { class: 'gps-actions' },
      h('button', { disabled: status.busy || media.length === 0, title: media.length === 0 ? 'Link a video first' : 'Read the GPS a GoPro wrote into each linked video', onclick: () => { model.readVideos() } }, 'Read GPS from videos'),
      h('button', { disabled: status.busy, title: 'A CSV with latitude, longitude and time columns', onclick: () => { model.importCsv() } }, 'Import CSV…'),
    ),
    ...(status.text ? [h('div', { class: status.error ? 'gps-status gps-error' : 'gps-status' }, status.text)] : []),
    h('div', { class: 'gps-head' }, 'Tracks'),
    ...(tracks.length > 0 ? tracks : [h('div', { class: 'gps-note' }, 'No tracks yet.')]),
    h('div', { class: 'gps-head' }, 'Map'),
    h('div', { class: 'gps-row' },
      h('label', {}, 'basemap', basemap),
      ...(config.basemap === 'custom' ? [h('input', {
        class: 'gps-url', type: 'text', value: config.tileUrl ?? '', placeholder: OSM_TILE_URL,
        title: 'A tile address with {z}, {x} and {y}',
        onchange: (e) => { model.setBasemap('custom', (e.currentTarget as HTMLInputElement).value.trim()) },
      })] : []),
    ),
    h('div', { class: 'gps-note' },
      config.basemap === 'none'
        ? 'Tracks are drawn without a map under them; nothing is fetched.'
        : 'Map tiles are fetched from the tile server, which therefore sees which area is being looked at. Choose “None” to keep a study site private.'),
    h('div', { class: 'gps-note' }, 'The map is a tile beside the video. Click a track on it to move the playhead there.'),
  ))
}
