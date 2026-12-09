// What the desktop indexer writes for a set of fixture documents, in a
// canonical form pymumo's indexer must reproduce exactly
// (pymumo/tests/test_collection.py reads the same file). Database row ids
// and file paths differ between machines, so the form names documents by
// title and orders every table by its own content.
// UPDATE_COLLECTION_INDEX=1 rewrites the expected readings.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { AnnotationStore, schema, TokenStore } from '@mumo/core'
import type { TokenRecord } from '@mumo/core'
import { emitMMEAF, packMumo } from '@mumo/serialization'
import { addFolder, COLLECTION_SCHEMA_VERSION, openDb } from '../src/main/collection-db.js'
import { syncFolders } from '../src/main/collection-sync.js'

const repo = resolve(__dirname, '../../..')
const readingsPath = join(repo, 'pymumo/tests/data/collection_index.json')
/** title → document. pymumo indexes the same files under the same titles. */
const FIXTURES: Record<string, string> = {
  game13: 'packages/mumo/public/symbol/game13.mumo',
  naima: 'packages/mumo/public/providence/naima-010312-annotated.mumo',
  edges: 'pymumo/tests/data/grounding_edges.mumo',
  // Built below: what the real documents lack (bookmarks, timed tokens,
  // participant attributes, an untimed utterance, every kind of slot).
  synthetic: 'pymumo/tests/data/collection_fixture.mumo',
}

function buildSyntheticFixture(): Uint8Array {
  const store = new AnnotationStore()
  store.addParticipant('A', { attrs: { role: 'teacher', age: '34' } }, 'p-a')
  store.addParticipant('B', {}, 'p-b')
  const tokens: TokenRecord[] = []
  const tokenTimes: Record<string, { start: number | null; end: number | null }> = {}
  const utterance = (id: string, participant: string, times: [number, number] | null, words: string[], markOn?: [number, number]) => {
    let offset = 0
    const inline: ReturnType<typeof schema.text>[] = []
    words.forEach((word, index) => {
      const add = (kind: TokenRecord['kind'], text: string, tokenId: string) => {
        tokens.push({ id: tokenId, uttId: id, kind, text, startOffset: offset, endOffset: offset + text.length })
        offset += text.length
      }
      if (index > 0) {
        add('ws', ' ', `${id}-s${index}`)
        inline.push(schema.text(' ', markOn && index > markOn[0] && index <= markOn[1] ? [schema.marks['annotation']!.create({ id: `m-${id}` })] : []))
      }
      add('word', word, `${id}-w${index}`)
      inline.push(schema.text(word, markOn && index >= markOn[0] && index <= markOn[1] ? [schema.marks['annotation']!.create({ id: `m-${id}` })] : []))
      if (times) {
        const step = (times[1] - times[0]) / words.length
        tokenTimes[`${id}-w${index}`] = { start: times[0] + step * index, end: times[0] + step * (index + 1) }
      }
    })
    return schema.node('utterance', { id, participant, startTimeSeconds: times?.[0] ?? null, endTimeSeconds: times?.[1] ?? null }, inline)
  }
  const doc = schema.node('doc', null, [
    utterance('u1', 'A', [1, 3], ['we', 'press', 'seven', 'now'], [1, 2]),
    utterance('u2', 'B', [3.5, 5], ['okay', 'seven']),
    utterance('u3', 'A', null, ['later', 'maybe']),
    utterance('u4', 'B', [8, 9], ['done']),
  ])
  const tokenStore = new TokenStore()
  tokenStore.loadTokens(tokens)
  store.loadTokenTimes(tokenTimes)

  store.addBookmark('opening', 0.5, 4, { note: 'first try', code: 'repair' }, 'bm-1')
  store.addBookmark('end', 7, 10, {}, 'bm-2')
  store.addBookmark('silence', 20, 21, {}, 'bm-3')

  const gesture = store.addTier('gesture', { participant: 'B' })
  store.addAnnotation('point', [{ type: 'time', start: 2, end: 2.5 }], { tierId: gesture.id }, 'g-1')
  store.addAnnotation('nod', [{ type: 'time', start: 4, end: 4.2 }], { tierId: gesture.id }, 'g-2')
  store.addAnnotation('shrug', [{ type: 'time', start: 30, end: 31 }], { tierId: gesture.id }, 'g-3')
  const stance = store.addTier('stance', { constraint: 'symbolic_association' })
  // A dependent tier, the way the app writes one: an annotation per
  // utterance (blockNodeId), its value as its type.
  store.addAnnotation('sure', [], { tierId: stance.id, blockNodeId: 'u4' }, 's-1')
  store.addAnnotation('hedged', [], { tierId: stance.id, blockNodeId: 'u2' }, 's-2')
  // …including on an utterance with no times yet, which EAF cannot hold.
  store.addAnnotation('tentative', [], { tierId: stance.id, blockNodeId: 'u3' }, 's-3')

  const repair = store.addPatternSchema({
    name: 'Repair',
    slots: [
      { id: 'ss-trouble', name: 'trouble', label: 'Trouble', anchorKind: 'textlet', metrics: [{ id: 'ms-kind', name: 'Kind', type: 'categorical' }] },
      { id: 'ss-fix', name: 'fix', anchorKind: 'utterance', metrics: [{ id: 'ms-sure', name: 'Sure', type: 'boolean' }] },
      { id: 'ss-word', name: 'word', anchorKind: 'any', metrics: [] },
      { id: 'ss-when', name: 'when', anchorKind: 'any', metrics: [] },
    ],
  }, 'ps-repair')
  store.addPatternSchema({ name: 'Unused', slots: [] }, 'ps-unused')
  store.addAnnotation('textlet', [{ type: 'mark', markId: 'm-u1' }], { utteranceId: 'u1' }, 'a-trouble')
  store.addAnnotation('utterance', [{ type: 'utterance', uttId: 'u2' }], { utteranceId: 'u2' }, 'a-fix')
  store.addAnnotation('token', [{ type: 'token', tokenId: 'u2-w1' }], {}, 'a-word')
  store.addAnnotation('span', [{ type: 'time', start: 8.2, end: 8.6 }], {}, 'a-when')
  store.addPattern(repair.id, [
    { id: 'si-1', schemaSlotId: 'ss-trouble', annotationId: 'a-trouble', metrics: [{ schemaId: 'ms-kind', value: 'wrong key' }] },
    { id: 'si-2', schemaSlotId: 'ss-fix', annotationId: 'a-fix', metrics: [{ schemaId: 'ms-sure', value: true }] },
    { id: 'si-3', schemaSlotId: 'ss-word', annotationId: 'a-word', metrics: [] },
    { id: 'si-4', schemaSlotId: 'ss-when', annotationId: 'a-when', metrics: [] },
  ], {}, 'pat-1')
  store.addPattern(repair.id, [{ id: 'si-5', schemaSlotId: 'ss-fix', annotationId: 's-2', metrics: [] }], {}, 'pat-2')

  const mmeaf = emitMMEAF(doc.toJSON() as Parameters<typeof emitMMEAF>[0], store, {}, tokenStore)
  return packMumo({ mmeaf, artifacts: [] })
}

const round = (value: unknown): unknown => typeof value === 'number' ? Math.round(value * 1000) / 1000 : value
const rows = (db: Database.Database, sql: string, ...params: unknown[]): Array<Record<string, unknown>> =>
  (db.prepare(sql).all(...params) as Array<Record<string, unknown>>)
    .map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, round(value)])))

export function canonicalIndex(db: Database.Database): unknown {
  const documents: Record<string, unknown> = {}
  for (const doc of db.prepare('SELECT id, title FROM documents ORDER BY title').all() as Array<{ id: number; title: string }>) {
    const participants = rows(db, 'SELECT id, label FROM participants WHERE document_id = ? ORDER BY label, id', doc.id).map(p => ({
      label: p['label'],
      attrs: Object.fromEntries(rows(db, 'SELECT key, value FROM participant_attrs WHERE participant_id = ? ORDER BY key', p['id']).map(a => [a['key'], a['value']])),
    }))
    const patterns = rows(db, 'SELECT rowid, pattern_id, schema_name, start_s, end_s, speakers, summary FROM patterns WHERE document_id = ? ORDER BY pattern_id', doc.id).map(({ rowid, ...pattern }) => ({
      ...pattern,
      slots: rows(db, 'SELECT id, slot_name, value_text FROM pattern_slots WHERE pattern_rowid = ? ORDER BY id', rowid).map(({ id, ...slot }) => ({
        ...slot,
        utterances: rows(db, 'SELECT utterance_pm_id FROM pattern_slot_utterances WHERE slot_id = ? ORDER BY utterance_pm_id', id).map(u => u['utterance_pm_id']),
      })),
      metrics: rows(db, 'SELECT slot_name, metric_name, value FROM pattern_metrics WHERE pattern_rowid = ? ORDER BY id', rowid),
      speaker_list: rows(db, 'SELECT speaker FROM pattern_speakers WHERE pattern_rowid = ? ORDER BY speaker', rowid).map(s => s['speaker']),
    }))
    documents[doc.title] = {
      participants,
      utterances: rows(db, 'SELECT utterance_id, pos, speaker, start_s, end_s, text FROM utterances WHERE document_id = ? ORDER BY pos', doc.id),
      tokens: rows(db, 'SELECT token_id, utterance_pm_id, pos, kind, text, start_s, end_s FROM tokens WHERE document_id = ? ORDER BY utterance_pm_id, pos', doc.id),
      pattern_schemas: rows(db, 'SELECT name FROM pattern_schemas WHERE document_id = ? ORDER BY name', doc.id).map(s => s['name']),
      patterns,
      tier_annotations: rows(db, 'SELECT ann_id, tier_name, pos, participant, value, start_s, end_s, utterance_pm_id FROM tier_annotations WHERE document_id = ? ORDER BY tier_name, pos, ann_id', doc.id),
      bookmarks: rows(db, 'SELECT bookmark_id, label, start_s, end_s, created_at, note, code, transcript_excerpt FROM bookmarks WHERE document_id = ? ORDER BY bookmark_id', doc.id),
    }
  }
  return { schema_version: COLLECTION_SCHEMA_VERSION, fixtures: FIXTURES, documents }
}

describe('collection index (shared with pymumo)', () => {
  it('indexes the fixture documents the way pymumo must', async () => {
    if (process.env['UPDATE_COLLECTION_INDEX'] === '1') writeFileSync(join(repo, FIXTURES['synthetic']!), buildSyntheticFixture())
    const folder = mkdtempSync(join(tmpdir(), 'mumo-parity-'))
    const db = openDb(':memory:')
    try {
      for (const [title, path] of Object.entries(FIXTURES)) copyFileSync(join(repo, path), join(folder, `${title}.mumo`))
      addFolder(db, folder)
      expect(await syncFolders(db)).toMatchObject({ updated: Object.keys(FIXTURES).length })
      const readings = JSON.parse(JSON.stringify(canonicalIndex(db))) as { documents: Record<string, Record<string, unknown[]>> }
      if (process.env['UPDATE_COLLECTION_INDEX'] === '1') writeFileSync(readingsPath, `${JSON.stringify(readings, null, 1)}\n`)
      expect(existsSync(readingsPath), 'run with UPDATE_COLLECTION_INDEX=1 to write the readings').toBe(true)
      expect(readings).toEqual(JSON.parse(readFileSync(readingsPath, 'utf8')))
      // The fixtures exercise every indexed table that has content to index.
      const total = (table: string) => Object.values(readings.documents).reduce((sum, doc) => sum + doc[table]!.length, 0)
      for (const table of ['participants', 'utterances', 'tokens', 'pattern_schemas', 'patterns', 'tier_annotations', 'bookmarks']) {
        expect(total(table), table).toBeGreaterThan(0)
      }
    } finally {
      db.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
