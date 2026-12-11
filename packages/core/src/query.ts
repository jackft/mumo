import type {
  AnnotationStore, Annotation, TierDef, TierConstraint,
  Pattern, PatternSchema, SlotSchema, SlotInstance, MetricValue,
} from './store.js'
import type { TokenStore } from './token-store.js'
import type { TokenRecord, ID, UtteranceAttrs, AnchorJSON } from './types.js'
import type { PMNode } from './utils.js'

// Re-exported from utils.ts (its real home — frameBlockIndices there needs
// it too, and utils can't import query without a cycle).
import { utteranceRefOf } from './utils.js'
import { isSaidAt } from './textlet.js'
export { utteranceRefOf }

/** Is this annotation referenced by anything besides itself — a pattern
 *  slot, a relation (mentions/realizes/etc., either endpoint), another
 *  annotation's parentAnnId (ELAN-style child tiers), or a grounding act
 *  said there? Callers use this
 *  before deleting an annotation that's been displaced from whatever used
 *  to point at it (e.g. a pattern slot refilled with something else) — an
 *  annotation can be legitimately shared (the same textlet filling two
 *  slots, or picked from a tier), so it's only safe to delete once NOTHING
 *  else still depends on it. This covers every CORE reference shape; an
 *  app layer with its own feature-key conventions (e.g. the notebook's
 *  insertNear ordering chain) must OR in its own check — core doesn't know
 *  app-private keys. */
export function isAnnotationReferenced(store: AnnotationStore, annId: ID): boolean {
  return (
    store.allPatterns().some(p => p.slots.some(s => s.annotationId === annId)) ||
    store.relationsFor(annId).length > 0 ||
    store.allAnnotations().some(a => a.id !== annId && a.features.parentAnnId === annId) ||
    isSaidAt(store, annId)
  )
}

// TokenView

export class TokenView {
  constructor(
    private readonly _record: TokenRecord,
    private readonly _ctx: MumoContext,
  ) {}

  get id():   ID                  { return this._record.id }
  get text(): string              { return this._record.text }
  get kind(): TokenRecord['kind'] { return this._record.kind }

  /** The raw TokenRecord. */
  get record(): TokenRecord { return this._record }

  /** Attrs of the containing utterance, or null if the block is not in the doc. */
  get utterance(): UtteranceAttrs | null {
    return this._ctx._uttAttrs(this._record.uttId)
  }

  /** 0-based index among non-ws tokens in this utterance. */
  get index(): number {
    const tokens = this._ctx._tokenStore?.getUttTokens(this._record.uttId) ?? []
    return tokens.filter(t => t.kind !== 'ws').findIndex(t => t.id === this._record.id)
  }

  /** Symbolic annotations anchored to this token (POS tags, glosses, etc.). */
  get tierAnnotations(): AnnotationView[] {
    return this._ctx.annotationsForToken(this._record.id)
  }

  /** Stored time. Either side may be null (open boundary). */
  get time(): { start: number | null; end: number | null } | null {
    return this._ctx._store.getTokenTime(this._record.id) ?? null
  }

  /** Token time clamped to utterance bounds. Open boundaries filled from utterance edges. */
  get boundedTime(): { start: number; end: number } | null {
    const utt  = this.utterance
    const uttS = utt?.startTimeSeconds ?? null
    const uttE = utt?.endTimeSeconds ?? null
    const stored = this.time

    const start = (stored?.start !== null && stored?.start !== undefined)
      ? stored.start : uttS
    const end = (stored?.end !== null && stored?.end !== undefined)
      ? stored.end : uttE

    if (start === null || end === null) return null
    return {
      start: uttS !== null ? Math.max(start, uttS) : start,
      end:   uttE !== null ? Math.min(end,   uttE) : end,
    }
  }
}

// AnnotationView

export class AnnotationView {
  constructor(
    private readonly _ann: Annotation,
    private readonly _ctx: MumoContext,
  ) {}

  get id():       ID                      { return this._ann.id }
  get type():     string                  { return this._ann.type }
  get features(): Record<string, unknown> { return this._ann.features }
  get anchors():  AnchorJSON[]            { return this._ann.anchors }

  /** The raw Annotation object. */
  get annotation(): Annotation { return this._ann }

  /** Resolved time. Symbolic annotations walk the parent chain to find a time anchor. */
  get time(): { start: number; end: number } | null {
    return this._ctx._resolveAnnotationTime(this._ann, new Set())
  }

  /** Patterns that have a slot pointing to this annotation. */
  get patterns(): PatternView[] {
    return this._ctx.patternsForAnnotation(this._ann.id)
  }

  /** The utterance this annotation falls within. */
  get utterance(): UtteranceAttrs | null {
    return this._ctx._utteranceForAnnotation(this._ann)
  }

  /** Direct child annotations. */
  get children(): AnnotationView[] {
    return this._ctx._store.childrenOf(this._ann.id)
      .map(child => new AnnotationView(child, this._ctx))
  }

  /** Parent annotation, or null for root-level annotations. */
  get parent(): AnnotationView | null {
    const p = this._ctx._store.parentOf(this._ann.id)
    return p ? new AnnotationView(p, this._ctx) : null
  }

  /** The tier this annotation belongs to. */
  get tier(): TierDef | null {
    const tierId = this._ann.features.tierId
    return tierId ? (this._ctx._store.getTier(tierId) ?? null) : null
  }

  /** The constraint of this annotation's tier (via its LinguisticType). */
  get constraint(): TierConstraint | null {
    const tierId = this._ann.features.tierId
    return this._ctx._store.resolveTierConstraint(tierId) ?? null
  }
}

// SlotView

export class SlotView {
  constructor(
    private readonly _slot: SlotInstance,
    private readonly _frameSchema: PatternSchema | null,
    private readonly _ctx: MumoContext,
  ) {}

  get id():           ID            { return this._slot.id }
  get schemaSlotId(): ID            { return this._slot.schemaSlotId }
  get metrics():      MetricValue[] { return this._slot.metrics }

  /** The raw SlotInstance. */
  get instance(): SlotInstance { return this._slot }

  /** SlotSchema definition for this slot. */
  get schema(): SlotSchema | null {
    return this._frameSchema?.slots.find(s => s.id === this._slot.schemaSlotId) ?? null
  }

  /** The annotation this slot points to. */
  get annotation(): AnnotationView | null {
    const ann = this._ctx._store.getAnnotation(this._slot.annotationId)
    return ann ? new AnnotationView(ann, this._ctx) : null
  }

  /** Resolved time span of this slot's annotation. Pattern-ref fills resolve to the
   *  nested pattern's bounding time box. */
  get time(): { start: number; end: number } | null {
    const ann = this._ctx._store.getAnnotation(this._slot.annotationId)
    if (!ann) return null
    const own = this._ctx._resolveAnnotationTime(ann, new Set())
    if (own) return own
    return this.refPattern?.time ?? null
  }

  /** The nested pattern this slot references, for pattern-anchored fills; null otherwise. */
  get refPattern(): PatternView | null {
    const ann = this._ctx._store.getAnnotation(this._slot.annotationId)
    const refId = ann?.features.patternId as ID | undefined
    if (!refId) return null
    const f = this._ctx._store.getPattern(refId)
    return f ? new PatternView(f, this._ctx) : null
  }

  /** Metric value by metric *name* (resolved through the slot's schema). */
  metric(name: string): string | number | boolean | null {
    const metricSchema = this.schema?.metrics.find(m => m.name === name)
    if (!metricSchema) return null
    return this._slot.metrics.find(m => m.schemaId === metricSchema.id)?.value ?? null
  }

  /** The utterance this slot is anchored to. */
  get utterance(): UtteranceAttrs | null {
    const ann = this._ctx._store.getAnnotation(this._slot.annotationId)
    if (!ann) return null
    return this._ctx._utteranceForAnnotation(ann)
  }

  /**
   * EAF annotations for this slot via its utterance, falling back to time-overlap.
   * Optionally filtered by tier name.
   */
  annotationsOverlapping(tierName?: string): AnnotationView[] {
    const ann = this._ctx._store.getAnnotation(this._slot.annotationId)
    const utt = ann ? this._ctx._utteranceForAnnotation(ann) : null
    if (utt) {
      return this._ctx.annotationsForUtterance(utt.id, tierName)
    }
    const t = this.time
    if (!t) return []
    const anns = this._ctx.annotationsOverlapping(t.start, t.end)
    return tierName ? anns.filter(a => a.tier?.name === tierName) : anns
  }
}

// PatternView

export class PatternView {
  constructor(
    private readonly _frame: Pattern,
    private readonly _ctx: MumoContext,
  ) {}

  get id():   ID              { return this._frame.id }
  get notes(): Record<string, import('./types.js').NoteEntry[]> | undefined { return this._frame.notes }

  /** The raw Pattern object. */
  get pattern(): Pattern { return this._frame }

  /** The PatternSchema this pattern was created from. */
  get schema(): PatternSchema | null {
    return this._ctx._store.getPatternSchema(this._frame.schemaId) ?? null
  }

  /** SlotViews for all slots in this pattern. */
  get slots(): SlotView[] {
    const schema = this.schema
    return this._frame.slots.map(s => new SlotView(s, schema, this._ctx))
  }

  /** Bounding time box spanning all slot times in this pattern, including nested
   *  pattern-ref fills (recursive, cycle-guarded). */
  get time(): { start: number; end: number } | null {
    return this._timeRec(new Set())
  }

  /** @internal Recursive time rollup sharing one visited set across the nest. */
  _timeRec(visited: Set<ID>): { start: number; end: number } | null {
    if (visited.has(this._frame.id)) return null
    visited.add(this._frame.id)
    let start: number | null = null
    let end:   number | null = null
    for (const sv of this.slots) {
      const ann = this._ctx._store.getAnnotation(sv.instance.annotationId)
      if (!ann) continue
      const t = this._ctx._resolveAnnotationTime(ann, new Set())
        ?? sv.refPattern?._timeRec(visited)
        ?? null
      if (!t) continue
      if (start === null || t.start < start) start = t.start
      if (end   === null || t.end   > end)   end   = t.end
    }
    if (start === null || end === null) return null
    return { start, end }
  }

  /** Nested patterns referenced by pattern-anchored fills, optionally only those in the named slot. */
  nested(slotName?: string): PatternView[] {
    const out: PatternView[] = []
    for (const sv of this.slots) {
      if (slotName !== undefined && sv.schema?.name !== slotName) continue
      const ref = sv.refPattern
      if (ref) out.push(ref)
    }
    return out
  }

  /** The pattern (and the fill) that references this pattern, or null for roots. */
  parent(): { pattern: PatternView; slot: SlotView } | null {
    for (const f of this._ctx._store.allPatterns()) {
      if (f.id === this._frame.id) continue
      const schema = this._ctx._store.getPatternSchema(f.schemaId) ?? null
      for (const s of f.slots) {
        const ann = this._ctx._store.getAnnotation(s.annotationId)
        if (ann?.features.patternId === this._frame.id) {
          return { pattern: new PatternView(f, this._ctx), slot: new SlotView(s, schema, this._ctx) }
        }
      }
    }
    return null
  }

  /** Walk parent() links to the top-level pattern of this nest (cycle-guarded). */
  root(): PatternView {
    const visited = new Set<ID>([this._frame.id])
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let cur: PatternView = this
    for (;;) {
      const p = cur.parent()
      if (!p || visited.has(p.pattern.id)) return cur
      visited.add(p.pattern.id)
      cur = p.pattern
    }
  }

  /** EAF-tier annotations overlapping any slot in this pattern, optionally filtered by tier name. */
  annotationsOverlapping(tierName?: string): AnnotationView[] {
    const t = this.time
    if (!t) return []
    const anns = this._ctx.annotationsOverlapping(t.start, t.end)
    if (!tierName) return anns
    return anns.filter(a => a.tier?.name === tierName)
  }

  /** Get a slot by schema name, label, or 0-based index. */
  slot(nameOrIndex: string | number): SlotView | null {
    const schema = this.schema
    if (!schema) return null

    let slotDef: SlotSchema | undefined
    if (typeof nameOrIndex === 'number') {
      slotDef = schema.slots[nameOrIndex]
    } else {
      slotDef = schema.slots.find(s => s.name === nameOrIndex || s.label === nameOrIndex)
    }
    if (!slotDef) return null

    const instance = this._frame.slots.find(s => s.schemaSlotId === slotDef.id)
    if (!instance) return null
    return new SlotView(instance, schema, this._ctx)
  }
}

// Sequence query result shapes

/** One node of a recursive sequence nest: this pattern's own turns plus its expansions. */
export interface SequenceTreeNode {
  pattern: PatternView
  /** Non-pattern fills (the turns of this pair), time-sorted. */
  turns: SlotView[]
  /** Pattern-ref fills, grouped with the slot they occupy (pre/insert/post/...). */
  expansions: { slotName: string; fill: SlotView; node: SequenceTreeNode }[]
}

/** A flattened member turn of a sequence nest. */
export interface SequenceTurn {
  slot: SlotView
  pattern: PatternView
  depth: number
  /** Slot-name path from the root pattern down to this turn's pattern. */
  path: string[]
  time: { start: number; end: number } | null
}

// MumoContext

export class MumoContext {
  /** Utterance attrs by node ID, computed once - _doc is an immutable snapshot. */
  private readonly _uttById = new Map<ID, UtteranceAttrs>()
  /** Utterances in document order (for time-overlap scans). */
  private readonly _utts: UtteranceAttrs[] = []

  constructor(
    private readonly _doc: PMNode,
    readonly _store: AnnotationStore,
    readonly _tokenStore?: TokenStore,
  ) {
    _doc.forEach(node => {
      const id = node.attrs['id'] as ID | null
      if (!id) return
      const utt: UtteranceAttrs = {
        id,
        participant: (node.attrs['participant'] as string | undefined) ?? '',
        startTimeSeconds: (node.attrs['startTimeSeconds'] as number | null) ?? null,
        endTimeSeconds:   (node.attrs['endTimeSeconds']   as number | null) ?? null,
      }
      this._uttById.set(id, utt)
      this._utts.push(utt)
    })
  }

  // Token queries

  token(id: ID): TokenView | null {
    const record = this._tokenStore?.getToken(id)
    return record ? new TokenView(record, this) : null
  }

  allTokens(): TokenView[] {
    return (this._tokenStore?.allTokens() ?? []).map(t => new TokenView(t, this))
  }

  // Annotation queries

  annotation(id: ID): AnnotationView | null {
    const ann = this._store.getAnnotation(id)
    return ann ? new AnnotationView(ann, this) : null
  }

  allAnnotations(): AnnotationView[] {
    return this._store.allAnnotations().map(a => new AnnotationView(a, this))
  }

  // Pattern queries

  pattern(id: ID): PatternView | null {
    const f = this._store.getPattern(id)
    return f ? new PatternView(f, this) : null
  }

  allPatterns(): PatternView[] {
    return this._store.allPatterns().map(f => new PatternView(f, this))
  }

  // Cross-reference queries

  /** Annotations whose time anchor overlaps [start, end] (seconds). */
  annotationsOverlapping(start: number, end: number): AnnotationView[] {
    return this._store.annotationsInRange(start, end)
      .map(ann => new AnnotationView(ann, this))
  }

  /** Patterns with at least one slot overlapping [start, end], optionally filtered by schema name. */
  patternsOverlapping(start: number, end: number, schemaName?: string): PatternView[] {
    let patterns = this._store.allPatterns()
    if (schemaName !== undefined) {
      const schema = this._store.allPatternSchemas().find(s => s.name === schemaName)
      if (!schema) return []
      patterns = patterns.filter(f => f.schemaId === schema.id)
    }
    return patterns
      .filter(f => {
        const t = new PatternView(f, this).time
        return t !== null && t.start < end && t.end > start
      })
      .map(f => new PatternView(f, this))
  }

  /**
   * Annotations overlapping the utterance's time span plus their ref/symbolic children.
   * Optionally filtered by tier name.
   */
  annotationsForUtterance(uttId: ID, tierName?: string): AnnotationView[] {
    const utt = this._uttAttrs(uttId)
    if (!utt || utt.startTimeSeconds === null || utt.endTimeSeconds === null) return []
    let aligned = this.annotationsOverlapping(utt.startTimeSeconds, utt.endTimeSeconds)
    if (tierName) aligned = aligned.filter(a => a.tier?.name === tierName)
    const seen = new Set(aligned.map(a => a.id))
    const result = [...aligned]
    for (const ann of aligned) {
      for (const child of ann.children) {
        if (!seen.has(child.id)) {
          seen.add(child.id)
          result.push(child)
        }
      }
    }
    return result
  }

  /** Symbolic annotations anchored to this token (POS tags, glosses, etc.). */
  annotationsForToken(tokenId: ID): AnnotationView[] {
    return this._store.childrenOf(tokenId)
      .map(ann => new AnnotationView(ann, this))
  }

  /** All patterns that have a slot pointing to the given annotation ID. */
  patternsForAnnotation(annId: ID): PatternView[] {
    return this._store.allPatterns()
      .filter(f => f.slots.some(s => s.annotationId === annId))
      .map(f => new PatternView(f, this))
  }

  // Sequence queries (recursive pattern nests)

  /** Patterns with a fill anchored (directly) to the given utterance. */
  patternsForUtterance(uttId: ID): PatternView[] {
    const out: PatternView[] = []
    for (const f of this._store.allPatterns()) {
      const hit = f.slots.some(s => {
        const ann = this._store.getAnnotation(s.annotationId)
        return ann !== undefined && utteranceRefOf(ann) === uttId
      })
      if (hit) out.push(new PatternView(f, this))
    }
    return out
  }

  /**
   * The full nested trees containing the given utterance: for each pattern that
   * holds the turn (at any depth), walk to the nest's root and build its tree.
   */
  sequenceTreeFor(uttId: ID): SequenceTreeNode[] {
    const roots = new Map<ID, PatternView>()
    for (const pv of this.patternsForUtterance(uttId)) {
      const root = pv.root()
      roots.set(root.id, root)
    }
    return [...roots.values()].map(r => this._buildSequenceTree(r, new Set()))
  }

  /** The nested tree rooted at the given pattern. */
  sequenceTree(patternId: ID): SequenceTreeNode | null {
    const pv = this.pattern(patternId)
    return pv ? this._buildSequenceTree(pv, new Set()) : null
  }

  /**
   * Flattened member turns of a pattern, chronological, with their role metric,
   * nesting depth, and slot-name path from the root.
   */
  allTurnsOf(patternId: ID, opts: { recursive?: boolean } = {}): SequenceTurn[] {
    const pv = this.pattern(patternId)
    if (!pv) return []
    const out: SequenceTurn[] = []
    const walk = (p: PatternView, depth: number, path: string[], visited: Set<ID>) => {
      if (visited.has(p.id)) return
      visited.add(p.id)
      for (const sv of p.slots) {
        const ref = sv.refPattern
        if (ref) {
          if (opts.recursive) walk(ref, depth + 1, [...path, sv.schema?.name ?? '?'], visited)
          continue
        }
        out.push({
          slot: sv,
          pattern: p,
          depth,
          path,
          time: sv.time,
        })
      }
    }
    walk(pv, 0, [], new Set())
    out.sort((a, b) => (a.time?.start ?? Infinity) - (b.time?.start ?? Infinity))
    return out
  }

  /** All non-ref fills (across every pattern) whose named metric equals the given value
   *  (e.g. turnsWithMetric('position', 'Fb')). Metric names come from the schema — no
   *  special-cased names here. */
  turnsWithMetric(metricName: string, value: string): SequenceTurn[] {
    const out: SequenceTurn[] = []
    for (const pv of this.allPatterns()) {
      for (const sv of pv.slots) {
        if (sv.refPattern) continue
        if (sv.metric(metricName) === value) {
          out.push({ slot: sv, pattern: pv, depth: 0, path: [], time: sv.time })
        }
      }
    }
    out.sort((a, b) => (a.time?.start ?? Infinity) - (b.time?.start ?? Infinity))
    return out
  }

  /** Nested patterns referenced by fills whose named metric equals the given value
   *  (e.g. nestedWithMetric('type', 'repair') → all repair expansions). */
  nestedWithMetric(metricName: string, value: string): PatternView[] {
    const out: PatternView[] = []
    for (const pv of this.allPatterns()) {
      for (const sv of pv.slots) {
        const ref = sv.refPattern
        if (ref && sv.metric(metricName) === value) out.push(ref)
      }
    }
    return out
  }

  /** @internal */
  private _buildSequenceTree(pv: PatternView, visited: Set<ID>): SequenceTreeNode {
    const node: SequenceTreeNode = { pattern: pv, turns: [], expansions: [] }
    if (visited.has(pv.id)) return node
    visited.add(pv.id)
    for (const sv of pv.slots) {
      const ref = sv.refPattern
      if (ref) {
        node.expansions.push({
          slotName: sv.schema?.name ?? '?',
          fill: sv,
          node: this._buildSequenceTree(ref, visited),
        })
      } else {
        node.turns.push(sv)
      }
    }
    node.turns.sort((a, b) => (a.time?.start ?? Infinity) - (b.time?.start ?? Infinity))
    return node
  }

  // Internal helpers

  /** @internal Resolve which utterance a given annotation belongs to. */
  _utteranceForAnnotation(ann: Annotation): UtteranceAttrs | null {
    // 1. Direct utterance/block reference in features or anchors
    const directId = utteranceRefOf(ann)
    if (directId) {
      const utt = this._uttAttrs(directId)
      if (utt) return utt
    }
    // 2. Fall back to time overlap
    const t = this._resolveAnnotationTime(ann, new Set())
    if (!t) return null
    return this._uttByTime(t.start, t.end)
  }

  /** @internal Find the first utterance whose time span overlaps [start, end]. */
  _uttByTime(start: number, end: number): UtteranceAttrs | null {
    for (const utt of this._utts) {
      const s = utt.startTimeSeconds
      const e = utt.endTimeSeconds
      if (s !== null && e !== null && s <= end && e >= start) return utt
    }
    return null
  }

  /** @internal */
  _uttAttrs(uttId: ID): UtteranceAttrs | null {
    return this._uttById.get(uttId) ?? null
  }

  /** @internal Walk parent chain to resolve a concrete time span. */
  _resolveAnnotationTime(ann: Annotation, visited: Set<ID>): { start: number; end: number } | null {
    if (visited.has(ann.id)) return null  // cycle guard
    visited.add(ann.id)

    // 1. Own time anchor
    const timeAnchor = ann.anchors.find(
      (a): a is Extract<AnchorJSON, { type: 'time' }> => a.type === 'time'
    )
    if (timeAnchor) return { start: timeAnchor.start, end: timeAnchor.end }

    // 2. Token time (symbolic tier anchored to a token)
    const tokenNodeId = ann.features.tokenNodeId
    if (tokenNodeId) {
      const tt = this._store.getTokenTime(tokenNodeId)
      if (tt && tt.start !== null && tt.end !== null)
        return { start: tt.start, end: tt.end }
    }

    // 3. Parent annotation (symbolic tier referencing another annotation)
    const parentAnnId = ann.features.parentAnnId
    if (parentAnnId) {
      const parent = this._store.getAnnotation(parentAnnId)
      if (parent) return this._resolveAnnotationTime(parent, visited)
    }

    // 4. Utterance / block reference (in features or in the anchors array)
    const blockId = utteranceRefOf(ann)
    if (blockId) {
      const utt = this._uttAttrs(blockId)
      if (utt && utt.startTimeSeconds !== null && utt.endTimeSeconds !== null)
        return { start: utt.startTimeSeconds, end: utt.endTimeSeconds }
    }

    return null
  }
}
