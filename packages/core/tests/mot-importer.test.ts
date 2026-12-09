import { describe, it, expect } from 'vitest'
import { TrackSetStore, importMot } from '../src/index.js'

describe('importMot', () => {
  it('imports numeric tracking ids (the original MOT convention)', () => {
    const store = new TrackSetStore()
    const csv = ['1,1,100,100,50,50,-1,-1,-1,-1', '2,1,105,100,50,50,-1,-1,-1,-1'].join('\n')
    const ts = importMot(store, { csv, name: 'raw', videoRef: 'v', frameRate: 30, videoWidth: 1000, videoHeight: 1000 })
    expect(ts.tracks).toHaveLength(1)
    expect(ts.tracks[0]!.name).toBe('track-1')
  })

  it('imports named (non-numeric) tracking ids, e.g. an individual animal name', () => {
    const store = new TrackSetStore()
    const csv = [
      '1,Jo,100,100,50,50,-1,-1,-1,-1',
      '2,Jo,105,100,50,50,-1,-1,-1,-1',
      '1,Bibi,300,300,40,40,-1,-1,-1,-1',
    ].join('\n')
    const ts = importMot(store, { csv, name: 'raw', videoRef: 'v', frameRate: 30, videoWidth: 1000, videoHeight: 1000 })
    expect(ts.tracks.map((t) => t.name).sort()).toEqual(['track-Bibi', 'track-Jo'])
    const jo = ts.tracks.find((t) => t.name === 'track-Jo')!
    expect(jo.frameCount).toBe(2) // frames 1-2 (1-indexed in CSV) -> 0-based frames 0-1
  })

  it('skips rows with a blank/whitespace-only tracking id rather than crashing', () => {
    const store = new TrackSetStore()
    const csv = ['1, ,100,100,50,50,-1,-1,-1,-1', '1,ok,100,100,50,50,-1,-1,-1,-1'].join('\n')
    const ts = importMot(store, { csv, name: 'raw', videoRef: 'v', frameRate: 30, videoWidth: 1000, videoHeight: 1000 })
    expect(ts.tracks).toHaveLength(1)
    expect(ts.tracks[0]!.name).toBe('track-ok')
  })
})
