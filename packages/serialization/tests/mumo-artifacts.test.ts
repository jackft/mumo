import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8 } from 'fflate'
import { packMumo, unpackMumo } from '../src/index.js'

const MMEAF = '<?xml version="1.0"?><ANNOTATION_DOCUMENT/>'

describe('.mumo artifacts', () => {
  it('stores embedded artifact bytes under a stable Core id', () => {
    const packed = packMumo({
      mmeaf: MMEAF,
      artifacts: [
        { id: 'manual', filename: 'director/manual.pdf', data: strToU8('%PDF-demo') },
        { id: 'keypad', filename: 'keypad.png', data: new Uint8Array([1, 2, 3]) },
      ],
    })

    const unpacked = unpackMumo(packed)
    expect(unpacked.artifactEntries).toEqual([
      { id: 'manual', path: 'artifacts/0/manual.pdf' },
      { id: 'keypad', path: 'artifacts/1/keypad.png' },
    ])
    expect(strFromU8(unpacked.artifacts.get('manual')!)).toBe('%PDF-demo')
    expect(Array.from(unpacked.artifacts.get('keypad')!)).toEqual([1, 2, 3])
  })

  it('keeps old archives artifact-free', () => {
    const unpacked = unpackMumo(packMumo({ mmeaf: MMEAF }))
    expect(unpacked.manifest.artifacts).toBeUndefined()
    expect(unpacked.artifactEntries).toEqual([])
    expect(unpacked.artifacts.size).toBe(0)
  })

  it('preserves embedded HTML bytes exactly', () => {
    const html = '<!doctype html><html><body><p>7423 → 8423</p></body></html>'
    const packed = packMumo({
      mmeaf: MMEAF,
      artifacts: [{ id: 'manual-html', filename: 'manual.html', data: strToU8(html) }],
    })
    expect(strFromU8(unpackMumo(packed).artifacts.get('manual-html')!)).toBe(html)
  })
})
