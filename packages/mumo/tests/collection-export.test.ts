import { describe, expect, it } from 'vitest'
import { collectionItemsToCsv, csvFileName, resultsToCsv, rowsToCsv } from '../src/collection/collectionExport.js'

describe('collection CSV export', () => {
  it('quotes commas, quotes and newlines, and leaves the rest bare', () => {
    expect(rowsToCsv([{ a: 'x, y', b: 'say "hi"', c: 'two\nlines', d: 3, e: null }]))
      .toBe('a,b,c,d,e\r\n"x, y","say ""hi""","two\nlines",3,\r\n')
  })

  it('writes one row per utterance with its document and time span', () => {
    const csv = resultsToCsv({ kind: 'utterances', result: { total: 1, items: [
      { utteranceId: 'u1', speaker: 'MOT', startS: 1.5, endS: 2, text: 'okay', snippet: '[okay]', docPath: '/c/a.mumo', docTitle: 'a' },
    ] } })
    expect(csv).toBe('document,path,start_s,end_s,speaker,text\r\na,/c/a.mumo,1.5,2,MOT,okay\r\n')
  })

  it('gives each pattern part and metric its own column, across schemas', () => {
    const base = { startS: 0, endS: 1, speakers: 'CHI', summary: null, docPath: '/c/a.mumo', docTitle: 'a' }
    const csv = resultsToCsv({ kind: 'patterns', result: { total: 2, items: [
      { ...base, patternId: 'p1', schemaName: 'Repair', slots: [{ slotName: 'initiation', valueText: 'huh' }, { slotName: 'initiation', valueText: 'what' }], metrics: [{ slotName: 'initiation', metricName: 'type', value: 'open' }] },
      { ...base, patternId: 'p2', schemaName: 'Pursuit', slots: [{ slotName: 'first', valueText: 'look' }], metrics: [] },
    ] } })
    const [header, first, second] = csv.trimEnd().split('\r\n')
    expect(header).toBe('document,path,start_s,end_s,schema,speakers,summary,slot:initiation,initiation.type,slot:first')
    expect(first).toBe('a,/c/a.mumo,0,1,Repair,CHI,,huh | what,open,')
    expect(second).toBe('a,/c/a.mumo,0,1,Pursuit,CHI,,,,look')
  })

  it('exports a saved collection with when each item was added', () => {
    const csv = collectionItemsToCsv([{ id: 1, kind: 'bookmark', docPath: '/c/a.mumo', refId: 'b1', startS: 3, endS: 4, label: 'turning point', note: null, addedAt: Date.UTC(2026, 0, 2), docTitle: 'a' }])
    expect(csv.split('\r\n')[1]).toBe('a,/c/a.mumo,bookmark,3,4,turning point,,2026-01-02T00:00:00.000Z')
  })

  it('makes a safe file name', () => {
    expect(csvFileName('utterances okay / "now"')).toBe('utterances-okay-now.csv')
    expect(csvFileName('  ')).toBe('results.csv')
  })
})
