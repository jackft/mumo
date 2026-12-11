/**
 * Collection search results and saved collections as CSV, for analysis
 * outside the app (R, pandas, a spreadsheet). One row per hit; every row
 * carries the document it came from and its time span, so a row can be
 * traced back to the recording.
 */
import type {
  AnnotationSearchResult, CollectionItem, CollectionSearchResult, PatternSearchResult,
  SequenceSearchResult, TierOverlapSearchResult, UtteranceSearchResult,
} from './collectionTypes.js'

/** One search's results, tagged with what kind of thing each item is. */
export type FetchedResults =
  | { kind: 'utterances'; result: UtteranceSearchResult }
  | { kind: 'annotations'; result: AnnotationSearchResult }
  | { kind: 'bookmarks'; result: CollectionSearchResult }
  | { kind: 'patterns'; result: PatternSearchResult }
  | { kind: 'sequences'; result: SequenceSearchResult }
  | { kind: 'overlaps'; result: TierOverlapSearchResult }

type Cell = string | number | null | undefined
type Row = Record<string, Cell>

function csvCell(value: Cell): string {
  if (value == null) return ''
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Rows to CSV. Columns appear in first-seen order, so rows may carry
 *  different keys (pattern slots vary by schema). */
export function rowsToCsv(rows: Row[], leading: string[] = []): string {
  const columns = [...leading]
  const seen = new Set(columns)
  for (const row of rows) for (const key of Object.keys(row)) if (!seen.has(key)) { seen.add(key); columns.push(key) }
  const lines = [columns.map(csvCell).join(',')]
  for (const row of rows) lines.push(columns.map(c => csvCell(row[c])).join(','))
  return lines.join('\r\n') + '\r\n'
}

const doc = (item: { docTitle: string | null; docPath: string }): Row => ({ document: item.docTitle ?? '', path: item.docPath })

export function resultsToCsv(fetched: FetchedResults): string {
  switch (fetched.kind) {
    case 'utterances':
      return rowsToCsv(fetched.result.items.map(u => ({
        ...doc(u), start_s: u.startS, end_s: u.endS, speaker: u.speaker, text: u.text,
      })), ['document', 'path', 'start_s', 'end_s', 'speaker', 'text'])
    case 'annotations':
      return rowsToCsv(fetched.result.items.map(a => ({
        ...doc(a), start_s: a.startS, end_s: a.endS, tier: a.tierName, participant: a.participant, value: a.value, utterance: a.uttText,
      })), ['document', 'path', 'start_s', 'end_s', 'tier', 'participant', 'value', 'utterance'])
    case 'bookmarks':
      return rowsToCsv(fetched.result.items.map(b => ({
        ...doc(b), start_s: b.startS, end_s: b.endS, label: b.label, code: b.code, note: b.note, excerpt: b.excerpt,
      })), ['document', 'path', 'start_s', 'end_s', 'label', 'code', 'note', 'excerpt'])
    case 'patterns':
      return rowsToCsv(fetched.result.items.map(p => {
        const row: Row = { ...doc(p), start_s: p.startS, end_s: p.endS, schema: p.schemaName, speakers: p.speakers, summary: p.summary }
        // A slot filled more than once keeps every value.
        for (const s of p.slots) {
          const key = `slot:${s.slotName}`
          row[key] = row[key] == null ? s.valueText : `${String(row[key])} | ${s.valueText ?? ''}`
        }
        for (const m of p.metrics) row[`${m.slotName}.${m.metricName}`] = m.value
        return row
      }), ['document', 'path', 'start_s', 'end_s', 'schema', 'speakers', 'summary'])
    case 'sequences':
      return rowsToCsv(fetched.result.items.map(h => ({
        ...doc(h),
        a_start_s: h.a.startS, a_end_s: h.a.endS, a_speaker: h.a.speaker, a_text: h.a.text,
        b_start_s: h.b.startS, b_end_s: h.b.endS, b_speaker: h.b.speaker, b_text: h.b.text,
        gap: h.gap,
      })), ['document', 'path'])
    case 'overlaps':
      return rowsToCsv(fetched.result.items.map(h => ({
        ...doc(h),
        a_tier: h.a.tierName, a_start_s: h.a.startS, a_end_s: h.a.endS, a_value: h.a.value,
        b_tier: h.b.tierName, b_start_s: h.b.startS, b_end_s: h.b.endS, b_value: h.b.value,
      })), ['document', 'path'])
  }
}

export function collectionItemsToCsv(items: CollectionItem[]): string {
  return rowsToCsv(items.map(item => ({
    ...doc(item), kind: item.kind, start_s: item.startS, end_s: item.endS, label: item.label, note: item.note,
    added_at: new Date(item.addedAt).toISOString(),
  })), ['document', 'path', 'kind', 'start_s', 'end_s', 'label', 'note', 'added_at'])
}

/** A file name safe on every platform, from a free-text name. */
export function csvFileName(name: string): string {
  const stem = name.trim().replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '')
  return `${stem || 'results'}.csv`
}
