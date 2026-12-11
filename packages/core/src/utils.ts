import type { AnnotationStore, Annotation, Pattern, PatternSchema } from './store.js'
import type { TokenStore } from './token-store.js'
import type { ID, AnchorJSON } from './types.js'

/** The mark anchor of an annotation's anchors, if it has one — the
 *  `anchors.find(a => a.type === 'mark')` typed-narrowing predicate repeated
 *  at every call site that needs "is this annotation grounded to a
 *  transcript span, and if so which mark." */
export function markAnchorOf(anchors: AnchorJSON[]): { type: 'mark'; markId: ID } | undefined {
  return anchors.find((a): a is { type: 'mark'; markId: ID } => a.type === 'mark')
}

/** Resolve which utterance an annotation belongs to, across all historical
 *  field spellings — the ONE way to answer "which utterance is this
 *  annotation about"; readers must never check an individual spelling
 *  directly or EAF-imported docs (blockNodeId) silently fall through.
 *  New writes always use `features.utteranceId`; the rest are legacy. */
export function utteranceRefOf(ann: Annotation): ID | undefined {
  if (ann.features.blockNodeId)  return ann.features.blockNodeId
  if (ann.features.utteranceId)  return ann.features.utteranceId
  for (const a of ann.anchors) {
    if (a.type === 'utterance') return a.uttId
    if (a.type === 'block')     return a.blockId
  }
  return undefined
}

type PMNodeMark = {
  type: { name: string }
  attrs: Record<string, unknown>
}

/** Minimal structural interface for a ProseMirror document node. */
export type PMNode = {
  isText: boolean
  text: string | undefined
  textContent: string
  type?: { name: string }
  nodeSize?: number
  marks?: readonly PMNodeMark[]
  attrs: Record<string, unknown>
  descendants?: (fn: (node: PMNode, pos: number) => boolean | undefined) => void
  forEach(fn: (node: PMNode, offset: number) => void): void
}

/** Text content of a block node, excluding suggestion_insert runs. */
export function baseTextContent(node: PMNode): string {
  let text = ''
  node.forEach(child => {
    if (child.isText && !child.marks?.some(m => m.type.name === 'suggestion_insert')) {
      text += child.text ?? ''
    }
  })
  return text
}

export function patternLabel(pattern: Pattern, patterns: Pattern[], patternSchemas: PatternSchema[]): string {
  const s = patternSchemas.find(x => x.id === pattern.schemaId)
  if (!s) return pattern.id.slice(0, 8)
  const sameSchema = patterns.filter(f => f.schemaId === pattern.schemaId)
  const idx = sameSchema.indexOf(pattern) + 1
  return sameSchema.length > 1 ? `${s.name} ${idx}` : s.name
}

function blockTag(block: PMNode): string {
  const label = block.attrs['participant'] as string | undefined
  return label ? `[${label}]` : ''
}

export function getWordRangeText(doc: PMNode, fromWordId: ID, toWordId: ID, tokenStore?: TokenStore): string {
  if (tokenStore) {
    const fromTok = tokenStore.getToken(fromWordId)
    const toTok   = tokenStore.getToken(toWordId)
    if (!fromTok || !toTok || fromTok.uttId !== toTok.uttId) return '—'
    let text = ''
    let tag = ''
    doc.forEach(block => {
      if (block.attrs['id'] !== fromTok.uttId) return
      tag  = blockTag(block)
      text = baseTextContent(block).slice(fromTok.startOffset, toTok.endOffset).trim()
    })
    if (!text) return '—'
    return tag ? `${tag} "${text}"` : `"${text}"`
  }
  return '—'
}

/** Raw text covered by an annotation mark — no decoration, no fallback
 *  placeholder, excluding not-yet-accepted suggestion_insert runs (same
 *  skip baseTextContent/getMarkText already apply). The shared primitive
 *  both this file's own getMarkText (below, decorated for display) and any
 *  caller wanting a plain snippet of what a mark actually covers should use. */
export function getMarkRawText(doc: PMNode, markId: ID): string {
  const parts: string[] = []
  doc.forEach(block => {
    block.descendants?.(node => {
      if (!node.isText) return true
      if (node.marks?.some(m => m.type.name === 'suggestion_insert')) return true
      if (node.marks?.some(m => m.type.name === 'annotation' && m.attrs['id'] === markId)) {
        parts.push(node.text ?? '')
      }
      return true
    })
  })
  return parts.join('').trim()
}

export function getMarkText(doc: PMNode, markId: ID): string {
  let tag = ''
  doc.forEach(block => {
    const hasMark = (node: PMNode) =>
      node.isText && node.marks?.some(m => m.type.name === 'annotation' && m.attrs['id'] === markId)
    let found = false
    block.descendants?.(node => { if (hasMark(node)) found = true; return true })
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- set inside the callback above, which control-flow analysis cannot see
    if (found) tag = blockTag(block)
  })
  const text = getMarkRawText(doc, markId)
  if (!text) return '—'
  return tag ? `${tag} "${text}"` : `"${text}"`
}

export function getTokenText(tokenId: ID, tokenStore: TokenStore, doc: PMNode, features?: Record<string, unknown>): string {
  let tok = tokenStore.getToken(tokenId)
  if (!tok) {
    const uttId = features?.['uttId'] as ID | undefined
    const startOffset = features?.['startOffset'] as number | undefined
    if (uttId !== undefined && startOffset !== undefined) {
      tok = tokenStore.getUttTokens(uttId).find(t => t.startOffset === startOffset)
    }
  }
  if (!tok) return '—'
  let participant = ''
  doc.forEach(block => {
    if (block.attrs['id'] === tok.uttId) participant = (block.attrs['participant'] as string | undefined) ?? ''
  })
  const tag = participant ? `[${participant}]` : ''
  return `${tag ? tag + ' ' : ''}"${tok.text}"`
}

export function getUttLabel(doc: PMNode, uttId: ID): string {
  let label = ''
  doc.forEach(node => {
    if (node.attrs['id'] !== uttId) return
    const participant = (node.attrs['participant'] as string | undefined) ?? '?'
    let text = ''
    node.forEach(inline => {
      if (inline.isText && !inline.marks?.some(m => m.type.name === 'suggestion_insert')) {
        text += inline.text ?? ''
      }
    })
    const preview = text.trim().slice(0, 40)
    label = `[${participant}] ${preview}${text.trim().length > 40 ? '…' : ''}`
  })
  return label || '—'
}

function frameBlockIndices(pattern: Pattern, doc: PMNode, store: AnnotationStore, tokenStore?: TokenStore): number[] {
  const blocks: PMNode[] = []
  doc.forEach(b => blocks.push(b))

  const blockIdxOf = (uttId: ID): number => blocks.findIndex(b => b.attrs['id'] === uttId)

  const indices: number[] = []
  for (const slot of pattern.slots) {
    const ann = store.getAnnotation(slot.annotationId)
    if (!ann) continue
    const uttId = utteranceRefOf(ann)
    if (uttId) { const i = blockIdxOf(uttId); if (i >= 0) indices.push(i) }
    const tokenId = ann.features['tokenId'] as ID | undefined
    if (tokenId) {
      const tok = tokenStore?.getToken(tokenId)
      if (tok) { const i = blockIdxOf(tok.uttId); if (i >= 0) indices.push(i) }
    }
    const markAnchor = ann.anchors.find(a => a.type === 'mark')
    if (markAnchor) {
      blocks.forEach((block, bi) => {
        block.descendants?.(node => {
          if (node.marks?.some(m => m.type.name === 'annotation' && m.attrs['id'] === markAnchor.markId))
            indices.push(bi)
          return true
        })
      })
    }
  }
  return indices
}

export function patternDocPos(pattern: Pattern, doc: PMNode, store: AnnotationStore, tokenStore?: TokenStore): number {
  const blocks: PMNode[] = []
  const offsets: number[] = []
  doc.forEach((b, off) => { blocks.push(b); offsets.push(off) })
  const indices = frameBlockIndices(pattern, doc, store, tokenStore)
  if (!indices.length) return Number.MAX_SAFE_INTEGER
  const minIdx = Math.min(...indices)
  return offsets[minIdx] ?? Number.MAX_SAFE_INTEGER
}

export function patternLineNums(
  pattern: Pattern,
  doc: PMNode,
  store: AnnotationStore,
  tokenStore?: TokenStore,
): { first: number; last: number } | null {
  const indices = frameBlockIndices(pattern, doc, store, tokenStore)
  if (!indices.length) return null
  return { first: Math.min(...indices) + 1, last: Math.max(...indices) + 1 }
}

export function sortPatternsByDocPos(
  ids: ID[],
  patterns: Pattern[],
  doc: PMNode,
  store: AnnotationStore,
): ID[] {
  const frameMap = new Map(patterns.map(f => [f.id, f]))
  return [...ids].sort((a, b) => {
    const fa = frameMap.get(a)
    const fb = frameMap.get(b)
    if (!fa) return 1
    if (!fb) return -1
    return patternDocPos(fa, doc, store) - patternDocPos(fb, doc, store)
  })
}
