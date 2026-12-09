// The collection index: a SQLite cache rebuilt from the .mumo files in the
// folders a user watches, plus the user's own saved queries and curated
// collections. Indexed here from the repository's real fixture documents.
import { copyFileSync, mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import {
  addCollectionItem, addFolder, COLLECTION_SCHEMA_VERSION, createCollection, deleteCollection, deleteSavedQuery,
  getAllCodeValues, getAllSpeakers, getParticipantFacets, getAllTierNames, getFolderDocuments, getFolders, listCollectionItems, listCollections,
  listSavedQueries, openDb, removeCollectionItem, removeFolder, search, searchAnnotations, searchPatterns, searchText, searchUtterances,
  searchUtterancesComposite, searchUtteranceSequences, upsertSavedQuery,
} from '../src/main/collection-db.js'
import { syncFolders } from '../src/main/collection-sync.js'
import { participantAttr } from '@mumo/mumo/collectionTypes'

const repo = resolve(__dirname, '../../..')
const GAME13 = join(repo, 'packages/mumo/public/symbol/game13.mumo')
const NAIMA = join(repo, 'packages/mumo/public/providence/naima-010312-annotated.mumo')

let db: Database.Database
let folder: string

beforeEach(() => {
  db = openDb(':memory:')
  folder = mkdtempSync(join(tmpdir(), 'mumo-collection-'))
  copyFileSync(GAME13, join(folder, 'game13.mumo'))
  copyFileSync(NAIMA, join(folder, 'naima.mumo'))
  addFolder(db, folder)
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

describe('indexing a watched folder', () => {
  it('indexes each document once, skips unchanged files, and follows edits and deletions', async () => {
    expect(await syncFolders(db)).toEqual({ scanned: 2, updated: 2, removed: 0 })
    expect(getFolderDocuments(db).map(d => d.docTitle).sort()).toEqual(['game13', 'naima'])
    expect(await syncFolders(db)).toEqual({ scanned: 2, updated: 0, removed: 0 })

    const later = new Date(Date.now() + 60_000)
    utimesSync(join(folder, 'game13.mumo'), later, later)            // "edited"
    expect(await syncFolders(db)).toEqual({ scanned: 2, updated: 1, removed: 0 })

    rmSync(join(folder, 'naima.mumo'))
    expect(await syncFolders(db)).toEqual({ scanned: 1, updated: 0, removed: 1 })
    expect(getFolderDocuments(db).map(d => d.docTitle)).toEqual(['game13'])
    expect(searchUtterances(db, {}).items.every(u => u.docTitle === 'game13')).toBe(true)
  })

  it('a file that is not a document is skipped, not fatal', async () => {
    copyFileSync(join(repo, 'package.json'), join(folder, 'broken.mumo'))
    expect(await syncFolders(db)).toEqual({ scanned: 3, updated: 2, removed: 0 })
  })

  it('removing a folder removes what was indexed from it', async () => {
    await syncFolders(db)
    removeFolder(db, folder)
    expect(getFolders(db)).toEqual([])
    expect(getFolderDocuments(db)).toEqual([])
    expect(searchUtterances(db, {}).total).toBe(0)
  })
})

describe('searching', () => {
  beforeEach(async () => { await syncFolders(db) })

  it('finds utterances by full text, with paging and a total', () => {
    const all = searchUtterances(db, {})
    expect(all.total).toBeGreaterThan(100)
    const firstPage = searchUtterances(db, { limit: 5 })
    expect(firstPage.items).toHaveLength(5)
    expect(firstPage.total).toBe(all.total)
    expect(searchUtterances(db, { limit: 5, offset: 5 }).items[0]!.utteranceId).not.toBe(firstPage.items[0]!.utteranceId)

    const hits = searchUtterances(db, { text: 'the' })
    expect(hits.total).toBeGreaterThan(0)
    expect(hits.total).toBeLessThan(all.total)
    expect(hits.items.every(u => /\bthe\b/i.test(u.text))).toBe(true)
    expect(hits.items[0]!.snippet).toContain('[')
  })

  it('narrows by speaker and by document', () => {
    const speakers = getAllSpeakers(db)
    expect(speakers.length).toBeGreaterThan(1)
    const one = searchUtterances(db, { speakers: [speakers[0]!] })
    expect(one.total).toBeGreaterThan(0)
    expect(one.items.every(u => u.speaker === speakers[0])).toBe(true)

    const game13Path = join(folder, 'game13.mumo')
    const inDoc = searchUtterances(db, { docPath: game13Path })
    expect(inDoc.total).toBeGreaterThan(0)
    expect(inDoc.items.every(u => u.docPath === game13Path)).toBe(true)
  })

  it('treats text as a regular expression when asked, and reports a bad one instead of throwing', () => {
    const regex = searchUtterances(db, { text: '^(yeah|okay)\\b', useRegex: true })
    expect(regex.total).toBeGreaterThan(0)
    expect(regex.items.every(u => /^(yeah|okay)\b/i.test(u.text))).toBe(true)

    const bad = searchUtterances(db, { text: '(', useRegex: true })
    expect(bad).toMatchObject({ total: 0, items: [] })
    expect(bad.error).toBeTruthy()
    // malformed full-text input is not an error: it is searched for literally
    expect(searchUtterances(db, { text: '"unclosed' }).error).toBeUndefined()
  })

  it('composite conditions agree with the simple search they generalise', () => {
    const simple = searchUtterances(db, { text: 'the' })
    const composite = searchUtterancesComposite(db, { groups: [[{ text: 'the' }]] })
    expect(composite.total).toBe(simple.total)
  })

  it('finds one utterance followed by another within a window', () => {
    const pairs = searchUtteranceSequences(db, { textA: 'okay', textB: 'the', withinUtts: 3 })
    expect(pairs.total).toBeGreaterThan(0)
    expect(pairs.items.length).toBeGreaterThan(0)
  })

  it('searches literally for text the full-text engine would reject', () => {
    // a hyphenated word is a syntax error to FTS5 as typed
    for (const typed of ['uh-huh', "can't", 'mm-hm okay', 'what?!']) {
      const result = searchUtterances(db, { text: typed })
      expect(result.error, typed).toBeUndefined()
    }
    expect(searchText(db, 'uh-huh')).toBe('"uh-huh"')
    // valid queries, including operators, are used as typed
    for (const typed of ['okay', '"the keypad"', 'okay OR yeah', 'key*', 'okay NOT yeah']) expect(searchText(db, typed)).toBe(typed)
    expect(searchText(db, '^uh-huh$', true)).toBe('^uh-huh$')        // regex mode: untouched
    expect(searchUtterances(db, { text: "it's" }).total).toBeGreaterThan(0)
  })

  it('patterns: who takes part is a different question from who speaks one part', () => {
    const repairs = searchPatterns(db, { schemaNames: ['Repair Initiation'] })
    expect(repairs.total).toBe(12)
    // the child takes part in some of these repairs…
    const withChild = searchPatterns(db, { schemaNames: ['Repair Initiation'], speakers: ['CHI'] })
    expect(withChild.total).toBeGreaterThan(0)
    // …but in this transcript it is always the mother who initiates
    const by = (speaker: string) => searchPatterns(db, { schemaNames: ['Repair Initiation'], slotSpeakers: [{ slot: 'Initiation', speakers: [speaker] }] }).total
    expect(by('MOT')).toBe(12)
    expect(by('CHI')).toBe(0)
    expect(searchPatterns(db, { schemaNames: ['Repair Initiation'], slotSpeakers: [{ slot: 'Trouble Source', speakers: ['CHI'] }] }).total).toBe(7)
  })

  it('searches tier annotations by tier', () => {
    const tiers = getAllTierNames(db)
    expect(tiers.length).toBeGreaterThan(0)
    const onTier = searchAnnotations(db, { tierNames: [tiers[0]!] })
    expect(onTier.total).toBeGreaterThan(0)
    expect(onTier.items.every(a => a.tierName === tiers[0])).toBe(true)
  })
})

describe('a document with bookmarks and an untimed utterance', () => {
  beforeEach(async () => {
    copyFileSync(join(repo, 'pymumo/tests/data/collection_fixture.mumo'), join(folder, 'small.mumo'))
    await syncFolders(db)
  })
  const small = () => join(folder, 'small.mumo')

  it('lists utterances in document order, an untimed one in its place', () => {
    expect(searchUtterances(db, { docPath: small() }).items.map(u => u.utteranceId)).toEqual(['u1', 'u2', 'u3', 'u4'])
  })

  it('finds people by what a document says about them, not only by label', () => {
    expect(getParticipantFacets(db).attrs).toEqual([
      { key: 'age', values: ['34'] },
      { key: 'role', values: ['Actor', 'Director', 'teacher'] },
    ])
    // role=Actor is ACT in game13 — and nobody elsewhere
    const actor = searchUtterances(db, { speakers: [participantAttr('role', 'Actor')], limit: 500 })
    const labelled = searchUtterances(db, { speakers: ['ACT'], limit: 500 })
    expect(actor.total).toBeGreaterThan(0)
    expect(actor.items.map(u => u.utteranceId)).toEqual(labelled.items.map(u => u.utteranceId))
    // values match whatever their capitalisation; a label and an attribute can be mixed
    expect(searchUtterances(db, { speakers: [participantAttr('role', 'TEACHER')] }).items.map(u => u.utteranceId)).toEqual(['u1', 'u3'])
    expect(searchUtterances(db, { speakers: [participantAttr('role', 'teacher'), 'B'], docPath: small() }).total).toBe(4)
    expect(searchUtterances(db, { speakers: [participantAttr('role', 'nobody')] }).total).toBe(0)
    // the same choice works for one part of a pattern, a sequence, and tier annotations
    const part = (slot: string) => searchPatterns(db, { schemaNames: ['Repair'], slotSpeakers: [{ slot, speakers: [participantAttr('role', 'teacher')] }] }).total
    expect(part('Trouble')).toBe(1)      // the teacher's words
    expect(part('fix')).toBe(0)          // B's
    expect(searchPatterns(db, { speakers: [participantAttr('age', '34')] }).total).toBe(1)
    expect(searchUtteranceSequences(db, { textA: 'press', textB: 'okay', withinUtts: 2, speakersA: [participantAttr('role', 'teacher')] }).total).toBe(1)
    expect(searchUtteranceSequences(db, { textA: 'press', textB: 'okay', withinUtts: 2, speakersB: [participantAttr('role', 'teacher')] }).total).toBe(0)
    expect(searchUtterancesComposite(db, { groups: [[{ speaker: participantAttr('role', 'Director') }, { text: 'okay' }]] }).total)
      .toBe(searchUtterances(db, { speakers: ['DIR'], text: 'okay' }).total)
    expect(searchAnnotations(db, { speakers: [participantAttr('role', 'Actor')], tierNames: ['button_press'] }).total)
      .toBe(searchAnnotations(db, { speakers: ['ACT'], tierNames: ['button_press'] }).total)
  })

  it('filters bookmarks by the code they were given, not by words that mention it', () => {
    expect(getAllCodeValues(db)).toEqual(['repair'])
    expect(search(db, { docPath: small() }).total).toBe(3)
    expect(search(db, { docPath: small(), codes: ['repair'] }).items.map(b => b.bookmarkId)).toEqual(['bm-1'])
    expect(search(db, { docPath: small(), text: 'first' }).items.map(b => b.bookmarkId)).toEqual(['bm-1'])   // its note
  })
})

describe("the user's own data", () => {
  it('saved queries: saving under an existing name replaces it', () => {
    upsertSavedQuery(db, 'repairs', '{"text":"no"}')
    upsertSavedQuery(db, 'repairs', '{"text":"wait"}')
    upsertSavedQuery(db, 'openings', '{"text":"hello"}')
    const saved = listSavedQueries(db)
    expect(saved.map(q => q.name).sort()).toEqual(['openings', 'repairs'])
    expect(saved.find(q => q.name === 'repairs')!.queryJson).toBe('{"text":"wait"}')
    deleteSavedQuery(db, saved.find(q => q.name === 'openings')!.id)
    expect(listSavedQueries(db).map(q => q.name)).toEqual(['repairs'])
  })

  it('curated collections hold items and lose them with the collection', () => {
    const id = createCollection(db, 'good repairs')
    addCollectionItem(db, id, { kind: 'utterance', docPath: '/x/game13.mumo', refId: 'u1', startS: 1, endS: 2, label: 'first' })
    addCollectionItem(db, id, { kind: 'bookmark', docPath: '/x/game13.mumo', refId: 'b1' })
    expect(listCollections(db)).toMatchObject([{ id, name: 'good repairs', itemCount: 2 }])
    const items = listCollectionItems(db, id)
    expect(items.map(i => i.kind).sort()).toEqual(['bookmark', 'utterance'])
    removeCollectionItem(db, items[0]!.id)
    expect(listCollectionItems(db, id)).toHaveLength(1)
    deleteCollection(db, id)
    expect(listCollections(db)).toEqual([])
    expect(listCollectionItems(db, id)).toEqual([])
  })

  it('survives a schema bump that rebuilds the index', async () => {
    const file = join(folder, 'collection.db')
    const first = openDb(file)
    addFolder(first, folder)
    await syncFolders(first)
    upsertSavedQuery(first, 'kept', '{}')
    expect(searchUtterances(first, {}).total).toBeGreaterThan(0)
    // An older database: same file, lower recorded version.
    first.prepare('UPDATE _schema_version SET version = ?').run(COLLECTION_SCHEMA_VERSION - 1)
    first.close()

    const reopened = openDb(file)
    expect(listSavedQueries(reopened).map(q => q.name)).toEqual(['kept'])   // user data kept
    expect(getFolders(reopened)).toEqual([folder])
    expect(searchUtterances(reopened, {}).total).toBe(0)                      // index dropped…
    await syncFolders(reopened)
    expect(searchUtterances(reopened, {}).total).toBeGreaterThan(0)           // …and rebuilt
    reopened.close()
  })
})
