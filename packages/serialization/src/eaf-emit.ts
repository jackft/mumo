/**
 * EAF/ETF emitter: mumo → ELAN Annotation Format 3.0 XML.
 *
 * Strategy:
 *   - utterance nodes  → ALIGNABLE_ANNOTATIONs on \`utterance:<participant>\` tiers
 *   - event nodes      → ALIGNABLE_ANNOTATIONs on `evt:<participant>:<tier>` tiers
 *   - word tokens      → ALIGNABLE_ANNOTATIONs on child word tiers (opt-in)
 *   - annotation store → TIER / LINGUISTIC_TYPE / CONTROLLED_VOCABULARY elements
 *   - symbolic_association / symbolic_subdivision → REF_ANNOTATIONs
 *   - patterns, textlets → lost (warn); preserved only in .mmeaf
 */

import { XMLBuilder } from 'fast-xml-parser'
import type { AnnotationStore, TierConstraint, TokenStore } from '@mumo/core'
import type { PMNodeJSON } from './types.js'
import { TimeSlotPool } from './time-slots.js'
import { IdMap } from './id-map.js'

// Constraint stereotype mapping

const CONSTRAINT_MAP: Record<TierConstraint, string> = {
  time_subdivision:    'Time_Subdivision',
  included_in:         'Included_In',
  symbolic_association:'Symbolic_Association',
  symbolic_subdivision:'Symbolic_Subdivision',
}

// XMLBuilder setup (exported so mmeaf-emit can share the same builder)

// eslint-disable-next-line @typescript-eslint/no-deprecated -- fast-xml-parser deprecated XMLBuilder in favor of the separate fast-xml-builder package; migrate when we next touch XML deps
export const eafXmlBuilder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  format: true,
  indentBy: '  ',
  suppressBooleanAttributes: false,
})

// Helpers

function isoDate(): string {
  return new Date().toISOString().slice(0, 19)
}

// Main export options

export interface EmitEAFOptions {
  includeWords?: boolean    // emit word-level token tiers (default: false)
  tokenStore?: TokenStore   // required when includeWords is true
  mediaUrl?: string         // MEDIA_DESCRIPTOR URL (raw path or http URL)
  mediaHash?: string        // content hash stored as a PROPERTY element
  relativeMediaUrl?: string // RELATIVE_MEDIA_URL (relative path for ELAN portability)
  extractedFrom?: string    // EXTRACTED_FROM attribute on MEDIA_DESCRIPTOR
  mimeType?: string
  timeOrigin?: number       // TIME_ORIGIN in milliseconds (media offset)
  isTemplate?: boolean      // emit ETF (no annotations, no time slots)
  author?: string
  language?: string         // BCP47 tag for document language (e.g. 'en', 'fr')
  additionalMedia?: Array<{ mediaUrl: string; mediaHash?: string; mimeType?: string; timeOrigin?: number; relativeMediaUrl?: string }>
  /** Passthrough PROPERTY elements (e.g. from an original EAF). mumo:mediaHash:* are always regenerated and must not be included here. */
  headerProperties?: Array<{ name: string; value: string }>
}

// buildEAFDocumentObject — returns the raw JS object before XMLBuilder
// (exported so mmeaf-emit can inject mm: data before a single build call)

export function buildEAFDocumentObject(
  doc: PMNodeJSON,
  store: AnnotationStore,
  opts: EmitEAFOptions = {},
  idMap: IdMap = new IdMap(),
  /** Filled with the ids of annotations EAF could not hold — see pruneOrphanRefs. */
  unrepresentable: Set<string> = new Set(),
): { '?xml': Record<string, unknown>; ANNOTATION_DOCUMENT: Record<string, unknown> } {
  const {
    includeWords = false,
    tokenStore,
    mediaUrl = '',
    mediaHash,
    relativeMediaUrl = '',
    extractedFrom = '',
    mimeType = '',
    timeOrigin,
    isTemplate = false,
    author = 'mumo',
    language,
    additionalMedia,
    headerProperties,
  } = opts

  const pool   = new TimeSlotPool()

  // Pass 1: collect transcript tiers and annotations from PM doc

  type AnnRow = {
    mumoId: string
    ts1?: string; ts2?: string          // for alignable
    parentMumoId?: string               // parent utterance (token rows)
    tStart?: number | null              // stored token times in seconds (token rows);
    tEnd?: number | null                //   null = open side (edge anchor), undefined = none stored
    value: string
  }
  const tierRows        = new Map<string, AnnRow[]>()
  const tierKind        = new Map<string, 'utterance'>()
  const tierParticipant = new Map<string, string>()
  const uttSpanByBlock  = new Map<string, { start: number; end: number }>()

  const transcriptLtId     = 'lt-utterance'
  const transcriptWordLtId = 'lt-token'

  function ensureTierRows(tierId: string): AnnRow[] {
    let rows = tierRows.get(tierId)
    if (!rows) { rows = []; tierRows.set(tierId, rows) }
    return rows
  }

  // Token TierDefs (hoisted above the doc pass: token collection depends on them)
  const allTiers      = store.allTiers()
  const ltWordTiers   = !isTemplate ? allTiers.filter(t => t.linguisticTypeId === 'lt-token' || t.linguisticTypeId === 'lt-token-ii') : []
  const hasLtWordTier = ltWordTiers.length > 0 && !!tokenStore
  const tokenTierByParticipant = new Map(ltWordTiers.filter(t => t.participant).map(t => [t.participant!, t]))

  if (!isTemplate) {
    for (const node of doc.content ?? []) {
      if (node.type === 'utterance') {
        const attrs = node.attrs ?? {}
        const participant: string = (attrs['participant'] as string | undefined) || 'unknown'
        const tierAttrRaw: string = (attrs['tier']        as string | undefined) ?? ''
        // 'utterance' is the reserved default tier attr — same as no custom tier
        const tierAttr = tierAttrRaw === 'utterance' ? '' : tierAttrRaw
        // TIER_IDs must be unique: custom base names get the participant suffix appended,
        // matching the timeline lane IDs (turn:ACT); default tiers are utterance:<participant>.
        // A suffix equal to the base is redundant and skipped (FA1, not FA1:FA1).
        const tierId = tierAttr
          ? (participant !== 'unknown' && participant !== tierAttr ? `${tierAttr}:${participant}` : tierAttr)
          : `utterance:${participant}`
        tierKind.set(tierId, 'utterance')
        if (participant && participant !== 'unknown') tierParticipant.set(tierId, participant)
        const s: number | null = (attrs['startTimeSeconds'] as number | null) ?? null
        const e: number | null = (attrs['endTimeSeconds']   as number | null) ?? null
        if (s === null) continue
        const ts1     = pool.id(s)
        const ts2     = pool.id(e ?? s + 1)
        const blockId = attrs['id'] as string
        ensureTierRows(tierId).push({ mumoId: blockId, ts1, ts2, value: baseTextContent(node) })

        if ((includeWords || hasLtWordTier) && tokenStore) {
          uttSpanByBlock.set(blockId, { start: s, end: e ?? s + 1 })
          const rows = ensureTierRows(`tokens:${tierId}`)
          for (const tok of tokenStore.getUttTokens(blockId)) {
            if (tok.kind === 'ws') continue
            // Stored times may be full spans, or open edge anchors ({start,null}/{null,end})
            // from lane promotion — presence of any stored time marks the lane as promoted.
            const t = store.getTokenTime(tok.id)
            rows.push({
              mumoId: tok.id, parentMumoId: blockId, value: tok.text,
              ...(t ? { tStart: t.start, tEnd: t.end } : {}),
            })
          }
        }

      }
    }
  }

  // Pass 2: store tiers

  const linguisticTypes = store.allLinguisticTypes()
  const vocabularies    = store.allVocabularies()
  const annotations     = store.allAnnotations()

  const annsByTier = new Map<string, typeof annotations>()
  for (const ann of annotations) {
    const tierId = ann.features['tierId']
    if (!tierId) continue
    let arr = annsByTier.get(tierId)
    if (!arr) { arr = []; annsByTier.set(tierId, arr) }
    arr.push(ann)
  }

  // Pre-register stable EAF IDs from import so roundtrip preserves annotation ID references.
  for (const ann of annotations) {
    const preferredId = ann.features['eafAnnotationId'] as string | undefined
    if (preferredId) idMap.eafId(ann.id, preferredId)
  }

  // Pre-register ALL time anchors so TIME_ORDER is complete
  if (!isTemplate) {
    for (const ann of annotations) {
      const timeAnchor = ann.anchors.find(a => a.type === 'time')
      if (timeAnchor?.type === 'time') {
        pool.id(timeAnchor.start)
        pool.id(timeAnchor.end)
      }
    }
  }

  // vocab-id → EAF CV_ID (used in both LINGUISTIC_TYPE and CONTROLLED_VOCABULARY sections)
  const vocabEafId = new Map<string, string>()
  for (const vocab of vocabularies) vocabEafId.set(vocab.id, vocab.name || vocab.id)

  // HEADER

  const headerObj: Record<string, unknown> = {
    '@_MEDIA_FILE': '',
    '@_TIME_UNITS': 'milliseconds',
  }
  const descriptors: Record<string, unknown>[] = []
  if (mediaUrl) {
    // MIME_TYPE is a required attribute — ELAN itself writes "unknown" when unresolvable
    const d: Record<string, unknown> = { '@_MEDIA_URL': mediaUrl, '@_MIME_TYPE': mimeType || 'unknown' }
    if (timeOrigin !== undefined && timeOrigin !== 0)      d['@_TIME_ORIGIN']        = String(Math.round(timeOrigin))
    if (extractedFrom)                                     d['@_EXTRACTED_FROM']     = extractedFrom
    if (relativeMediaUrl)                                  d['@_RELATIVE_MEDIA_URL'] = relativeMediaUrl
    descriptors.push(d)
  }
  for (const m of additionalMedia ?? []) {
    if (!m.mediaUrl) continue
    const d: Record<string, unknown> = { '@_MEDIA_URL': m.mediaUrl, '@_MIME_TYPE': m.mimeType || 'unknown' }
    if (m.timeOrigin !== undefined && m.timeOrigin !== 0)      d['@_TIME_ORIGIN']        = String(Math.round(m.timeOrigin))
    if (m.relativeMediaUrl)                                    d['@_RELATIVE_MEDIA_URL'] = m.relativeMediaUrl
    descriptors.push(d)
  }
  if (descriptors.length === 1)    headerObj['MEDIA_DESCRIPTOR'] = descriptors[0]
  else if (descriptors.length > 1) headerObj['MEDIA_DESCRIPTOR'] = descriptors

  // PROPERTY elements: passthrough first (excl. mumo:mediaHash:* which are regenerated), then content hashes
  const passthroughProps = (headerProperties ?? []).filter(p => !p.name.startsWith('mumo:mediaHash:'))
  const allHashes: Array<{ index: number; hash: string }> = []
  if (mediaHash) allHashes.push({ index: 0, hash: mediaHash })
  for (const [i, m] of (additionalMedia ?? []).entries()) {
    if (m.mediaHash) allHashes.push({ index: i + 1, hash: m.mediaHash })
  }
  const hashProps = allHashes.map(h => ({ '@_NAME': `mumo:mediaHash:${h.index}`, '#text': h.hash }))
  const allProps = [
    ...passthroughProps.map(p => ({ '@_NAME': p.name, '#text': p.value })),
    ...hashProps,
  ]
  if (allProps.length === 1)    headerObj['PROPERTY'] = allProps[0]
  else if (allProps.length > 1) headerObj['PROPERTY'] = allProps

  // TIER elements (TIME_ORDER is built afterwards — tier emission registers slots)

  const tierElems: Record<string, unknown>[] = []

  // Speaker transcript tiers
  for (const [tierId, rows] of tierRows) {
    if (tierId.startsWith('tokens:')) continue
    if (!tierKind.has(tierId)) continue
    const tp    = tierParticipant.get(tierId)
    const tierObj: Record<string, unknown> = { '@_LINGUISTIC_TYPE_REF': transcriptLtId, '@_TIER_ID': tierId }
    if (tp) tierObj['@_PARTICIPANT'] = tp
    tierObj['ANNOTATION'] = rows.map(row => ({
      ALIGNABLE_ANNOTATION: {
        '@_ANNOTATION_ID':   idMap.eafId(row.mumoId),
        '@_TIME_SLOT_REF1':  row.ts1!,
        '@_TIME_SLOT_REF2':  row.ts2!,
        ANNOTATION_VALUE:    row.value,
      },
    }))
    tierElems.push(tierObj)
  }

  // Word/token tiers (children of the utterance tiers). The tier's constraint follows
  // mumo's internal model: lt-token-ii TierDefs → Included_In; all tokens carrying real
  // stored times → Time_Subdivision; otherwise Symbolic_Subdivision REF_ANNOTATION
  // chains (like ELAN's Tokenize Tier). Emitted when includeWords is set, or for
  // participants that have a token TierDef (roundtrip of imported token tiers).
  const usedTokenLts = new Set<string>()
  for (const [tierId, rows] of tierRows) {
    if (!tierId.startsWith('tokens:')) continue
    const parentId = tierId.slice('tokens:'.length)
    if (!tierKind.has(parentId)) continue
    const tp      = tierParticipant.get(parentId)
    const tierDef = tp ? tokenTierByParticipant.get(tp) : undefined
    if (!includeWords && !tierDef) continue
    if (rows.length === 0) continue

    // Mirrors docToTimeline: a lane with ANY stored token time is a promoted
    // (time subdivision) lane — promotion only anchors the edges with open-sided
    // times, interior boundaries stay unstored until the user drags them.
    const constraint = tierDef?.linguisticTypeId === 'lt-token-ii' ? 'included_in'
      : rows.some(r => r.tStart !== undefined || r.tEnd !== undefined) ? 'time_subdivision'
      : 'symbolic_subdivision'
    const ltRef = constraint === 'included_in' ? 'lt-token-ii'
      : constraint === 'time_subdivision' ? 'lt-token-ts'
      : transcriptWordLtId
    usedTokenLts.add(ltRef)

    // tokens:<participant> for default utterance tiers, tokens:<customTier> otherwise;
    // an imported TierDef keeps its own name.
    const wordTierId = tierDef?.name || (parentId.startsWith('utterance:')
      ? `tokens:${parentId.slice('utterance:'.length)}`
      : tierId)

    let annElems: Record<string, unknown>[]
    if (constraint === 'symbolic_subdivision') {
      const prevByParent = new Map<string, string>()
      annElems = rows.map(row => {
        const eafId = idMap.eafId(row.mumoId)
        const refAnn: Record<string, unknown> = {
          '@_ANNOTATION_ID':  eafId,
          '@_ANNOTATION_REF': idMap.eafId(row.parentMumoId!),
          ANNOTATION_VALUE:   row.value,
        }
        const prev = prevByParent.get(row.parentMumoId!)
        if (prev) refAnn['@_PREVIOUS_ANNOTATION'] = prev
        prevByParent.set(row.parentMumoId!, eafId)
        return { REF_ANNOTATION: refAnn }
      })
    } else if (constraint === 'included_in') {
      // Included_In allows gaps: emit only tokens with a full stored span
      annElems = rows
        .filter(r => r.tStart != null && r.tEnd != null && r.tEnd > r.tStart)
        .map(row => ({
          ALIGNABLE_ANNOTATION: {
            '@_ANNOTATION_ID':  idMap.eafId(row.mumoId),
            '@_TIME_SLOT_REF1': pool.id(row.tStart!),
            '@_TIME_SLOT_REF2': pool.id(row.tEnd!),
            ANNOTATION_VALUE:   row.value,
          },
        }))
    } else {
      // Time_Subdivision: resolve the boundary chain per utterance the way the timeline
      // displays it — utterance edges fixed, stored boundaries honored, unstored ones
      // interpolated evenly between the nearest known neighbors.
      annElems = []
      const byParent = new Map<string, AnnRow[]>()
      for (const row of rows) {
        const list = byParent.get(row.parentMumoId!) ?? []
        list.push(row)
        byParent.set(row.parentMumoId!, list)
      }
      for (const [blockId, group] of byParent) {
        const span = uttSpanByBlock.get(blockId)
        if (!span) continue
        const n = group.length
        // boundaries[0..n]: outer two are the utterance edges
        const boundaries: Array<number | null> = [span.start]
        for (let i = 1; i < n; i++) {
          boundaries.push(group[i - 1]!.tEnd ?? group[i]!.tStart ?? null)
        }
        boundaries.push(span.end)
        // interpolate null runs between known neighbors
        for (let i = 1; i < n; i++) {
          if (boundaries[i] !== null) continue
          let k = i + 1
          while (boundaries[k] === null) k++
          const lo = boundaries[i - 1]!, hi = boundaries[k]!
          for (let m = i; m < k; m++) boundaries[m] = lo + ((hi - lo) * (m - i + 1)) / (k - i + 1)
        }
        // enforce monotonicity against inconsistent stored values
        for (let i = 1; i <= n; i++) {
          if ((boundaries[i] as number) < (boundaries[i - 1] as number)) boundaries[i] = boundaries[i - 1]!
        }
        group.forEach((row, i) => {
          annElems.push({
            ALIGNABLE_ANNOTATION: {
              '@_ANNOTATION_ID':  idMap.eafId(row.mumoId),
              '@_TIME_SLOT_REF1': pool.id(boundaries[i] as number),
              '@_TIME_SLOT_REF2': pool.id(boundaries[i + 1] as number),
              ANNOTATION_VALUE:   row.value,
            },
          })
        })
      }
    }

    tierElems.push({
      '@_LINGUISTIC_TYPE_REF': ltRef,
      '@_TIER_ID':             wordTierId,
      '@_PARENT_REF':          parentId,
      ...(tp ? { '@_PARTICIPANT': tp } : {}),
      ...(tierDef?.annotator     ? { '@_ANNOTATOR':      tierDef.annotator }     : {}),
      ...(tierDef?.defaultLocale ? { '@_DEFAULT_LOCALE': tierDef.defaultLocale } : {}),
      ANNOTATION: annElems,
    })
  }

  // Participant labels derived from transcript tier IDs (used to suppress ghost tiers below)
  const participantLabels = new Set<string>()
  for (const tierId of tierKind.keys()) {
    if (tierId.startsWith('utterance:')) participantLabels.add(tierId.slice('utterance:'.length))
  }

  // Store annotation tiers
  for (const tier of allTiers) {
    if (tier.linguisticTypeId === 'lt-token' || tier.linguisticTypeId === 'lt-token-ii') continue
    // isUttTier tiers are internal utterance-mirror tiers used by createUttSyncPlugin.
    // Utterances are already emitted as EAF transcript tiers via the PM doc path above,
    // so emitting isUttTier tiers again would produce duplicate TIER/ANNOTATION elements
    // (with identical IDs, since annotation IDs mirror PM node IDs).
    if (tier.isUttTier) continue
    const tierAnns   = annsByTier.get(tier.id) ?? []
    const lt         = linguisticTypes.find(l => l.id === tier.linguisticTypeId) ?? null
    const constraint = lt?.constraint
    const isRef      = constraint === 'symbolic_association' || constraint === 'symbolic_subdivision'
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    const ltRef      = lt?.name ?? tier.linguisticTypeId ?? `lt-${tier.name || tier.id}`
    const eafTierId  = tier.name || tier.id

    // Skip ghost participant-mirror tiers: no parent, name matches a participant label, all
    // annotations empty. These are artifacts of older exports that should not perpetuate.
    if (!tier.parentTierId && participantLabels.has(eafTierId) && tierAnns.every(a => !a.type || a.type.trim() === '')) continue

    const tierObj: Record<string, unknown> = {
      '@_LINGUISTIC_TYPE_REF': ltRef,
      '@_TIER_ID':             eafTierId,
    }
    if (tier.parentTierId) {
      const parentTier = allTiers.find(t => t.id === tier.parentTierId)
      tierObj['@_PARENT_REF'] = parentTier?.name || tier.parentTierId
    } else if (isRef && tier.participant) {
      // Symbolic tiers require a parent in EAF. Participant-scoped tiers without an
      // explicit parent are implicitly parented to the participant's utterance tier
      // (their annotations reference utterances via blockNodeId/utteranceId).
      const uttTierId = [...tierParticipant.entries()].find(([, p]) => p === tier.participant)?.[0]
      if (uttTierId) tierObj['@_PARENT_REF'] = uttTierId
    }
    if (tier.participant)    tierObj['@_PARTICIPANT']    = tier.participant
    if (tier.annotator)      tierObj['@_ANNOTATOR']      = tier.annotator
    if (tier.defaultLocale)  tierObj['@_DEFAULT_LOCALE'] = tier.defaultLocale

    if (!isTemplate) {
      const sortedAnns = isRef && constraint === 'symbolic_subdivision'
        ? sortByPrevChain(tierAnns)
        : tierAnns

      const annElems: Record<string, unknown>[] = []
      for (const ann of sortedAnns) {
        const eafId = idMap.eafId(ann.id)

        if (isRef) {
          const parentId    = ann.features['parentAnnId']
          const tokenNodeId  = ann.features['tokenNodeId']
          // Utterance-parented annotations (gloss/SA tiers) reference the utterance's
          // annotation — same EAF id as the PM block, so idMap resolves it directly.
          const blockNodeId  = ann.features['blockNodeId'] ?? ann.features['utteranceId']
          const parentEafId = parentId    ? idMap.eafId(parentId)
                            : tokenNodeId ? idMap.eafId(tokenNodeId)
                            : blockNodeId ? idMap.eafId(blockNodeId)
                            : ''
          // Skip ref annotations with no resolvable parent — they'd emit ANNOTATION_REF=""
          // which is invalid (xs:IDREF must be non-empty and reference an existing ID).
          if (!parentEafId) continue
          const cveRef = ann.features['cveRef'] as string | undefined
          const refAnn: Record<string, unknown> = {
            '@_ANNOTATION_ID':  eafId,
            '@_ANNOTATION_REF': parentEafId,
            ANNOTATION_VALUE:   ann.type,
          }
          if (constraint === 'symbolic_subdivision') {
            const prevId = ann.features['previousAnnId'] as string | undefined
            if (prevId) refAnn['@_PREVIOUS_ANNOTATION'] = idMap.eafId(prevId)
          }
          if (cveRef) refAnn['@_CVE_REF'] = cveRef
          annElems.push({ REF_ANNOTATION: refAnn })
        } else {
          const timeAnchor = ann.anchors.find(a => a.type === 'time')
          if (!timeAnchor) continue
          const cveRef = ann.features['cveRef'] as string | undefined
          const alignAnn: Record<string, unknown> = {
            '@_ANNOTATION_ID':  eafId,
            '@_TIME_SLOT_REF1': pool.id(timeAnchor.start),
            '@_TIME_SLOT_REF2': pool.id(timeAnchor.end),
            ANNOTATION_VALUE:   ann.type,
          }
          if (cveRef) alignAnn['@_CVE_REF'] = cveRef
          annElems.push({ ALIGNABLE_ANNOTATION: alignAnn })
        }
      }
      tierObj['ANNOTATION'] = annElems
    }

    tierElems.push(tierObj)
  }

  for (const eafId of pruneOrphanRefs(tierElems)) {
    const mumoId = idMap.mumoId(eafId)
    if (mumoId) unrepresentable.add(mumoId)
  }

  // TIME_ORDER (after tier emission so all slots are registered in the pool)

  const timeOrderObj = !isTemplate
    ? {
        TIME_SLOT: pool.sorted().map(s => ({
          '@_TIME_SLOT_ID': s.id,
          ...(s.ms !== null ? { '@_TIME_VALUE': String(s.ms) } : {}),
        })),
      }
    : undefined

  // LINGUISTIC_TYPE elements

  const ltElems: Record<string, unknown>[] = []

  ltElems.push({ '@_LINGUISTIC_TYPE_ID': transcriptLtId, '@_TIME_ALIGNABLE': 'true', '@_GRAPHIC_REFERENCES': 'false' })
  // Token LT variants, one per constraint actually used by an emitted token tier
  if (usedTokenLts.has('lt-token')) {
    ltElems.push({ '@_LINGUISTIC_TYPE_ID': 'lt-token',    '@_TIME_ALIGNABLE': 'false', '@_CONSTRAINTS': 'Symbolic_Subdivision', '@_GRAPHIC_REFERENCES': 'false' })
  }
  if (usedTokenLts.has('lt-token-ts')) {
    ltElems.push({ '@_LINGUISTIC_TYPE_ID': 'lt-token-ts', '@_TIME_ALIGNABLE': 'true',  '@_CONSTRAINTS': 'Time_Subdivision',     '@_GRAPHIC_REFERENCES': 'false' })
  }
  if (usedTokenLts.has('lt-token-ii')) {
    ltElems.push({ '@_LINGUISTIC_TYPE_ID': 'lt-token-ii', '@_TIME_ALIGNABLE': 'true',  '@_CONSTRAINTS': 'Included_In',          '@_GRAPHIC_REFERENCES': 'false' })
  }
  for (const lt of linguisticTypes) {
    const ltEafId      = lt.name || lt.id
    // Unconstrained LTs type top-level tiers, which must be time-alignable in ELAN.
    const timeAlignable = (!lt.constraint || lt.constraint === 'time_subdivision' || lt.constraint === 'included_in') ? 'true' : 'false'
    const ltObj: Record<string, unknown> = {
      '@_LINGUISTIC_TYPE_ID':  ltEafId,
      '@_TIME_ALIGNABLE':      timeAlignable,
      '@_GRAPHIC_REFERENCES':  'false',
    }
    if (lt.constraint)    ltObj['@_CONSTRAINTS']              = CONSTRAINT_MAP[lt.constraint]
    if (lt.vocabularyId)  ltObj['@_CONTROLLED_VOCABULARY_REF'] = vocabEafId.get(lt.vocabularyId) ?? lt.vocabularyId
    ltElems.push(ltObj)
  }

  // CONSTRAINT declarations (fixed set)

  const constraintElems = [
    { '@_DESCRIPTION': "Time subdivision of parent annotation's time interval, no time gaps allowed within this interval", '@_STEREOTYPE': 'Time_Subdivision' },
    { '@_DESCRIPTION': "Temporal subdivision of parent annotation's time interval, gaps are allowed",                      '@_STEREOTYPE': 'Included_In' },
    { '@_DESCRIPTION': '1-1 association with a parent annotation',                                                         '@_STEREOTYPE': 'Symbolic_Association' },
    { '@_DESCRIPTION': 'Symbolic subdivision of a parent annotation. Annotations refering to the same parent are ordered', '@_STEREOTYPE': 'Symbolic_Subdivision' },
  ]

  // CONTROLLED_VOCABULARY

  const externalRefs: Array<{ id: string; url: string }> = []
  const extRefIdByVocab = new Map<string, string>()
  let extRefCounter = 1
  for (const vocab of vocabularies) {
    if (!vocab.extRefUrl) continue
    const erId = `er${extRefCounter++}`
    extRefIdByVocab.set(vocab.id, erId)
    externalRefs.push({ id: erId, url: vocab.extRefUrl })
  }

  const langRef = language ?? 'und'

  const cvElems: Record<string, unknown>[] = vocabularies.map(vocab => {
    const cvEafId = vocabEafId.get(vocab.id) ?? vocab.id
    const erId    = extRefIdByVocab.get(vocab.id)
    const cvObj: Record<string, unknown> = { '@_CV_ID': cvEafId }
    if (erId) cvObj['@_EXT_REF'] = erId
    cvObj['CV_ENTRY_ML'] = vocab.entries.map(entry => {
      const entryObj: Record<string, unknown> = {
        '@_CVE_ID':  entry.id,
        CVE_VALUE: { '@_LANG_REF': langRef, '#text': entry.value },
      }
      if (entry.description) entryObj['DESCRIPTION'] = { '@_LANG_REF': langRef, '#text': entry.description }
      return entryObj
    })
    return cvObj
  })

  // EXTERNAL_REF declarations

  const extRefElems = externalRefs.map(er => ({
    '@_EXT_REF_ID': er.id,
    '@_TYPE':       'ecv',
    '@_VALUE':      er.url,
  }))

  // Assemble document object (EAF element order must be preserved)
  // EAF 3.0 schema sequence: HEADER, TIME_ORDER, TIER, LINGUISTIC_TYPE,
  // LOCALE, LANGUAGE, CONSTRAINT, CONTROLLED_VOCABULARY, LEXICON_REF,
  // REF_LINK_SET, EXTERNAL_REF

  const annotationDoc = {
    '@_AUTHOR':                        author,
    '@_DATE':                          isoDate(),
    '@_FORMAT':                        '3.0',
    '@_VERSION':                       '3.0',
    '@_xmlns:xsi':                     'http://www.w3.org/2001/XMLSchema-instance',
    '@_xsi:noNamespaceSchemaLocation': 'http://www.mpi.nl/tools/elan/EAFv3.0.xsd',
    HEADER:                            headerObj,
    ...(timeOrderObj            ? { TIME_ORDER:            timeOrderObj }                    : {}),
    ...(tierElems.length > 0    ? { TIER:                  tierElems }                       : {}),
    LINGUISTIC_TYPE:                   ltElems,
    ...(language                ? { LANGUAGE:              { '@_LANG_ID': language } }       : {}),
    CONSTRAINT:                        constraintElems,
    ...(cvElems.length > 0      ? { CONTROLLED_VOCABULARY: cvElems }                         : {}),
    ...(extRefElems.length > 0  ? { EXTERNAL_REF:          extRefElems }                     : {}),
  }

  return {
    '?xml': { '@_version': '1.0', '@_encoding': 'UTF-8' },
    ANNOTATION_DOCUMENT: annotationDoc,
  }
}

/**
 * Remove REF_ANNOTATIONs whose parent is not in the document, and return
 * their ids. EAF can only hang a dependent annotation off an annotation that
 * exists, and an utterance with no times yet has none — so a gloss on an
 * untimed utterance cannot be written as EAF. Leaving it in would produce a
 * file ELAN rejects (ANNOTATION_REF is an IDREF). Repeats until stable, since
 * a removed annotation may itself be the parent of another.
 */
function pruneOrphanRefs(tierElems: Record<string, unknown>[]): string[] {
  type Elem = Record<string, Record<string, string> | undefined>
  const annsOf = (tier: Record<string, unknown>): Elem[] => (tier['ANNOTATION'] as Elem[] | undefined) ?? []
  const idOf = (el: Elem): string => (el['REF_ANNOTATION'] ?? el['ALIGNABLE_ANNOTATION'])?.['@_ANNOTATION_ID'] ?? ''
  const present = new Set(tierElems.flatMap(tier => annsOf(tier).map(idOf)))
  const removed: string[] = []
  for (let changed = true; changed;) {
    changed = false
    for (const tier of tierElems) {
      const anns = annsOf(tier)
      const kept = anns.filter(el => {
        const ref = el['REF_ANNOTATION']
        if (!ref || present.has(ref['@_ANNOTATION_REF'] ?? '')) return true
        present.delete(idOf(el))
        removed.push(idOf(el))
        return false
      })
      if (kept.length !== anns.length) { tier['ANNOTATION'] = kept; changed = true }
    }
  }
  return removed
}

// emitEAF / emitETF

export function emitEAF(
  doc: PMNodeJSON,
  store: AnnotationStore,
  opts: EmitEAFOptions = {},
): string {
  return eafXmlBuilder.build(buildEAFDocumentObject(doc, store, opts))
}

export function emitETF(store: AnnotationStore, opts: Omit<EmitEAFOptions, 'isTemplate'> = {}): string {
  const emptyDoc: PMNodeJSON = { type: 'doc', content: [] }
  return emitEAF(emptyDoc, store, { ...opts, isTemplate: true })
}

// Helpers

/** Concatenated text of a node, skipping text nodes with suggestion_insert mark. */
function baseTextContent(node: PMNodeJSON): string {
  if (node.text !== undefined) {
    if (node.marks?.some(m => m.type === 'suggestion_insert')) return ''
    return node.text
  }
  return (node.content ?? []).map(baseTextContent).join('')
}

function sortByPrevChain(anns: ReturnType<AnnotationStore['allAnnotations']>) {
  const heads  = anns.filter(a => !a.features['previousAnnId'])
  const result: typeof anns = []
  for (const head of heads) {
    let cur: (typeof anns)[number] | undefined = head
    while (cur) {
      result.push(cur)
      const next = anns.find(a => a.features['previousAnnId'] === cur!.id)
      cur = next
    }
  }
  for (const a of anns) {
    if (!result.includes(a)) result.push(a)
  }
  return result
}
