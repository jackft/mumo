// The map: tracks drawn over a basemap, with a marker on each where it is
// at the playhead. Leaflet (BSD-2-Clause) draws it; it and its stylesheet
// are loaded the first time a map is shown, so a document without GPS
// never pays for them.

import type * as Leaflet from 'leaflet'
import type { Basemap } from './track.js'
import { OSM_TILE_URL, nearestIndex, positionAt, segmentsOf } from './track.js'
import type { GpsTrack } from './track.js'

/** A track as the map draws it: the stored track, and the document time
 *  its time 0 falls on. */
export interface DrawnTrack { track: GpsTrack; origin: number }

export interface MapState {
  tracks: DrawnTrack[]
  basemap: Basemap
  tileUrl: string | undefined
}

export interface MapView {
  /** Show these tracks (when they changed) with the markers at `atSeconds`. */
  update(state: MapState, atSeconds: number): void
  destroy(): void
}

const STYLE_ID = 'mumo-gps-map-style'
const MAP_CSS = `
.gps-map { width: 100%; height: 100%; min-height: 280px; background: var(--color-bg-1); font: inherit; }
.gps-map .leaflet-tooltip.gps-now {
  background: var(--color-bg-0); color: var(--color-text-1); border: 1px solid var(--color-border-strong);
  border-radius: 0; box-shadow: none; padding: 1px 5px; font-size: var(--font-2xs);
}
.gps-map .leaflet-tooltip.gps-now::before { display: none; }
.gps-map .leaflet-control-attribution { font-size: 9px; }
`

const ATTRIBUTION: Record<Basemap, string> = {
  osm: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  custom: '',
  none: '',
}

/** What of a track decides how it is drawn: when this is unchanged the
 *  lines stay as they are and only the markers move. */
function signature(state: MapState): string {
  return JSON.stringify([state.basemap, state.tileUrl, state.tracks.map(({ track }) => [track.id, track.name, track.color, track.t.length, track.t[0], track.t.at(-1)])])
}

export function createMapView(el: HTMLElement, seek: (seconds: number) => void): MapView {
  let destroyed = false
  let pending: { state: MapState; at: number } | null = null
  let live: { update(state: MapState, at: number): void; destroy(): void } | null = null

  void Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css?inline')]).then(([module, css]) => {
    if (destroyed) return
    const doc = el.ownerDocument
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement('style')
      style.id = STYLE_ID
      style.textContent = css.default + MAP_CSS
      doc.head.appendChild(style)
    }
    // The bundler gives the CommonJS build as `default`.
    const L = (module as { default?: typeof Leaflet }).default ?? module
    live = build(L, el, seek)
    if (pending) live.update(pending.state, pending.at)
  })

  return {
    update(state, at) { if (live) live.update(state, at); else pending = { state, at } },
    destroy() { destroyed = true; live?.destroy(); live = null },
  }
}

function build(L: typeof Leaflet, el: HTMLElement, seek: (seconds: number) => void) {
  const container = el.ownerDocument.createElement('div')
  container.className = 'gps-map'
  el.replaceChildren(container)
  const map = L.map(container, { zoomSnap: 0.5, attributionControl: true })
  map.attributionControl.setPrefix(false)
  map.setView([0, 0], 2)
  L.control.scale({ imperial: false }).addTo(map)

  // Tiles are fetched and shown from memory, not pointed at by <img>: the
  // desktop app's content policy allows requests to other servers but not
  // images from them.
  const FetchedTiles = L.TileLayer.extend({
    createTile(this: Leaflet.TileLayer, coords: Leaflet.Coords, done: Leaflet.DoneCallback): HTMLElement {
      const img = el.ownerDocument.createElement('img')
      img.alt = ''
      fetch(this.getTileUrl(coords))
        .then(res => res.ok ? res.blob() : Promise.reject(new Error(`tile HTTP ${res.status}`)))
        .then((blob) => {
          const url = URL.createObjectURL(blob)
          img.onload = () => { URL.revokeObjectURL(url); done(undefined, img) }
          img.onerror = () => { URL.revokeObjectURL(url); done(new Error('tile did not decode'), img) }
          img.src = url
        })
        .catch((err: unknown) => { done(err instanceof Error ? err : new Error(String(err)), img) })
      return img
    },
  }) as unknown as new (url: string, options: Leaflet.TileLayerOptions) => Leaflet.TileLayer

  let tiles: Leaflet.TileLayer | null = null
  const lines = L.layerGroup().addTo(map)
  const markers = new Map<string, Leaflet.CircleMarker>()
  let drawn = ''
  let shownIds = ''
  let state: MapState = { tracks: [], basemap: 'none', tileUrl: undefined }

  const resize = new ResizeObserver(() => { map.invalidateSize() })
  resize.observe(container)

  function redraw(): void {
    tiles?.remove()
    tiles = null
    const url = state.basemap === 'osm' ? OSM_TILE_URL : state.basemap === 'custom' ? state.tileUrl : undefined
    if (url) tiles = new FetchedTiles(url, { maxZoom: 19, attribution: ATTRIBUTION[state.basemap] }).addTo(map)

    lines.clearLayers()
    for (const marker of markers.values()) marker.remove()
    markers.clear()
    const all: Leaflet.LatLngTuple[] = []
    for (const { track, origin } of state.tracks) {
      for (const [from, to] of segmentsOf(track)) {
        const points: Leaflet.LatLngTuple[] = []
        for (let i = from; i <= to; i++) points.push([track.lat[i]!, track.lon[i]!])
        all.push(...points)
        // A white casing keeps the line readable on any basemap.
        L.polyline(points, { color: '#fff', weight: 6, opacity: 0.7, interactive: false }).addTo(lines)
        L.polyline(points, { color: track.color, weight: 3, opacity: 0.95 })
          .on('click', (e: Leaflet.LeafletMouseEvent) => {
            const i = nearestIndex(track, e.latlng.lat, e.latlng.lng)
            if (i >= 0) seek(Math.max(0, origin + track.t[i]!))
          })
          .addTo(lines)
      }
      markers.set(track.id, L.circleMarker([0, 0], { radius: 7, color: '#fff', weight: 2, fillColor: track.color, fillOpacity: 1, interactive: false })
        .bindTooltip(track.name, { permanent: true, direction: 'right', offset: [8, 0], className: 'gps-now' }))
    }
    // The view is set to the tracks when which tracks there are changes —
    // not on a rename or a recolour, which would undo the user's own zoom.
    const ids = state.tracks.map(d => d.track.id).join(' ')
    if (ids !== shownIds && all.length > 0) {
      shownIds = ids
      map.invalidateSize()
      map.fitBounds(L.latLngBounds(all), { padding: [24, 24], maxZoom: 18 })
    }
  }

  return {
    update(next: MapState, at: number): void {
      state = next
      const sig = signature(next)
      if (sig !== drawn) { drawn = sig; redraw() }
      for (const { track, origin } of state.tracks) {
        const marker = markers.get(track.id)
        if (!marker) continue
        const here = positionAt(track, at - origin)
        if (!here) { marker.remove(); continue }
        marker.setLatLng([here.lat, here.lon])
        if (!map.hasLayer(marker)) marker.addTo(map)
      }
      // Keep the camera that is being watched in view: when a marker walks
      // off the map, the map follows it.
      const visible = [...markers.values()].filter(m => map.hasLayer(m))
      if (visible.length > 0 && !visible.some(m => map.getBounds().contains(m.getLatLng()))) map.panTo(visible[0]!.getLatLng(), { animate: false })
    },
    destroy(): void {
      resize.disconnect()
      map.remove()
      container.remove()
    },
  }
}
