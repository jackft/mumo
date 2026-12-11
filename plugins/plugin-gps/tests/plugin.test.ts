// The plugin against a real host: tracks land in the document, the tab and
// the map appear with them.
import { describe, it, expect } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import type { LinkedMedia, MediaApi, TimeApi } from '@mumo/plugin-api'
import { PluginHost } from '@mumo/plugin-host'
import { GPS_PLUGIN_ID, gpsPlugin } from '../src/index.js'
import type { GpsConfig } from '../src/index.js'

const settle = () => new Promise<void>(r => setTimeout(r, 0))

function setup(media: LinkedMedia[], csv: { name: string; text: string } | null = null) {
  const store = new AnnotationStore()
  const seeks: number[] = []
  const time: TimeApi = { now: () => 0, seek: (t) => { seeks.push(t) }, onTick: () => () => {} }
  const mediaApi: MediaApi = { list: () => media, onChange: () => () => {} }
  const host = new PluginHost(store, time, { media: mediaApi })
  host.use(gpsPlugin({ pickCsv: () => Promise.resolve(csv) }))
  const run = async (id: string) => { host.commands().find(c => c.id === id)!.run(); await settle(); await settle() }
  const config = () => store.getPluginData(GPS_PLUGIN_ID) as GpsConfig | undefined
  const panel = () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    host.toolPanels().find(p => p.key === `${GPS_PLUGIN_ID}:gps`)?.mount(el)
    return el
  }
  return { host, run, config, panel, seeks }
}

const video = (key: string, offsetSeconds: number, data = new ArrayBuffer(32)): LinkedMedia => ({
  key, name: key.split('/').pop()!, kind: 'video', offsetSeconds,
  byteLength: () => Promise.resolve(data.byteLength),
  bytes: (start, end) => Promise.resolve(data.slice(start, end)),
})

const EXPORT = 'cts,date,GPS (Lat.) [deg],GPS (Long.) [deg]\n0,2024-05-01T10:00:00Z,-1.2,36.8\n1000,2024-05-01T10:00:01Z,-1.2001,36.8001\n2000,2024-05-01T10:00:02Z,-1.2002,36.8002'

describe('the GPS plugin', () => {
  it('shows nothing until there is a track', () => {
    const { host } = setup([video('GX010012.MP4', 0)])
    expect(host.toolPanels()).toEqual([])
    expect(host.displayPanels()).toEqual([])
    expect(host.commands().map(c => [c.id, c.menu])).toEqual([['gps:readVideos', 'file'], ['gps:importCsv', 'file']])
  })

  it('imports a CSV as a track on the clock of the video it was exported from', async () => {
    const { host, run, config, panel, seeks } = setup([video('/v/GX010011.MP4', 0), video('/v/GX010012.MP4', 40)], { name: 'GX010012-gps.csv', text: EXPORT })
    await run('gps:importCsv')
    const [track] = config()!.tracks
    expect(track).toMatchObject({ name: 'GX010012-gps', source: 'csv', mediaKey: '/v/GX010012.MP4', offset: 0, t: [0, 1, 2], lat: [-1.2, -1.2001, -1.2002] })
    expect(new Date(track!.startUtcMs!).toISOString()).toBe('2024-05-01T10:00:00.000Z')

    // The map is a tile beside the videos, and the tab is there.
    expect(host.displayPanels().map(p => [p.id, p.placement, p.interactive])).toEqual([['map', 'media', true]])
    const el = panel()
    expect(el.querySelector<HTMLInputElement>('.gps-name')!.value).toBe('GX010012-gps')
    expect(el.querySelector('.gps-meta')!.textContent).toContain('3 points')
    expect(el.querySelector('.gps-status')!.textContent).toContain('runs with GX010012.MP4')

    // "Go to" lands on the track's start: its video's place on the timeline.
    ;[...el.querySelectorAll('button')].find(b => b.textContent === 'Go to')!.click()
    expect(seeks).toEqual([40])
  })

  it('says why a file could not be read, and adds nothing', async () => {
    const { run, config, panel } = setup([], { name: 'notes.csv', text: 'a,b\n1,2' })
    await run('gps:importCsv')
    expect(config()).toBeUndefined()
    const status = panel().querySelector('.gps-status')!
    expect(status.className).toContain('gps-error')
    expect(status.textContent).toContain('no latitude and longitude columns')
  })

  it('reports a video that has no GoPro telemetry', async () => {
    const { run, config, panel } = setup([video('phone.mp4', 0)])
    await run('gps:readVideos')
    expect(config()).toBeUndefined()
    expect(panel().querySelector('.gps-status')!.textContent).toBe('phone.mp4: no GoPro telemetry in the file')
  })

  it('renames, re-times, unties and removes a track from the tab', async () => {
    const { run, config, panel } = setup([video('GX010012.MP4', 0)], { name: 'GX010012.csv', text: EXPORT })
    await run('gps:importCsv')
    const change = (el: HTMLElement, selector: string, value: string) => {
      const input = el.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!
      input.value = value
      input.dispatchEvent(new Event('change'))
    }
    change(panel(), '.gps-name', 'Tracker A')
    change(panel(), '.gps-offset', '-2.5')
    expect(config()!.tracks[0]).toMatchObject({ name: 'Tracker A', offset: -2.5, mediaKey: 'GX010012.MP4' })
    change(panel(), '.gps-track select', '')
    expect('mediaKey' in config()!.tracks[0]!).toBe(false)
    ;[...panel().querySelectorAll('button')].find(b => b.textContent === 'Remove')!.click()
    expect(config()!.tracks).toEqual([])
  })
})
