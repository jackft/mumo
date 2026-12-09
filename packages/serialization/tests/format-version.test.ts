import { describe, it, expect } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { AnnotationStore } from '@mumo/core'
import { MMEAF_FORMAT_VERSION, MUMO_ARCHIVE_VERSION, NewerFormatError, emitMMEAF, packMumo, parseMMEAF, unpackMumo } from '../src/index.js'

const doc = () => ({ type: 'doc', content: [] })

function fileWithAct(): string {
  const store = new AnnotationStore()
  store.addAnnotation('grounding-act', [], { target: 'cell-1', participant: 'p-1', act: 'acknowledge' }, 'act-1')
  return emitMMEAF(doc(), store)
}

const actFeatures = (xml: string) => parseMMEAF(xml).annotations.find(a => a.id === 'act-1')?.features

describe('format version', () => {
  it('stamps what it writes with the current version', () => {
    expect(fileWithAct()).toContain(`format_version="${MMEAF_FORMAT_VERSION}"`)
  })

  it('refuses a file written by a newer mumo, and says why', () => {
    const newer = fileWithAct().replace(/format_version="\d+"/, `format_version="${MMEAF_FORMAT_VERSION + 1}"`)
    expect(() => parseMMEAF(newer)).toThrow(NewerFormatError)
    expect(() => parseMMEAF(newer)).toThrow(/newer version of mumo/)
  })

  it('upgrades a version 1 file: the kind of an act was act="…"', () => {
    const v1 = fileWithAct().replace(/format_version="\d+"/, 'format_version="1"').replace(' type="acknowledge"', ' act="acknowledge"')
    expect(v1).toContain('act="acknowledge"')
    expect(actFeatures(v1)).toEqual({ target: 'cell-1', participant: 'p-1', act: 'acknowledge' })
  })

  it('reads a file with no version as version 1', () => {
    const unversioned = fileWithAct().replace(/ format_version="\d+"/, '').replace(' type="acknowledge"', ' act="acknowledge"')
    expect(actFeatures(unversioned)?.['act']).toBe('acknowledge')
  })

  it('reads a plain EAF, which has no mumo data and so no version', () => {
    const plain = fileWithAct().replace(/<mm:mumo_data[\s\S]*<\/mm:mumo_data>/, '')
    expect(parseMMEAF(plain).annotations).toEqual([])
  })

  it('refuses an archive laid out by a newer mumo', () => {
    const mmeaf = fileWithAct()
    expect(unpackMumo(packMumo({ mmeaf, images: [] })).manifest.version).toBe(MUMO_ARCHIVE_VERSION)
    const newer = zipSync({
      'manifest.json': strToU8(JSON.stringify({ version: MUMO_ARCHIVE_VERSION + 1, mmeaf: 'project.mmeaf', images: [] })),
      'project.mmeaf': strToU8(mmeaf),
    })
    expect(() => unpackMumo(newer)).toThrow(NewerFormatError)
  })
})
