// mm:logic — the built-in symbolic layer has its own elements instead of
// riding in the generic mm:annotation / mm:feature bag:
//
//   <mm:propositions>
//     <mm:proposition id name label status>
//       <mm:anchor …/> <mm:source><![CDATA[…]]></mm:source>
//       <mm:term><![CDATA[{json}]]></mm:term>
//     </mm:proposition>
//   </mm:propositions>
//   <mm:acts>
//     <mm:act id target participant type replaces said>   (type: introduce |
//       acknowledge | trouble | replace | reject)
//       <mm:anchor …/> <mm:evidence ref="…"/>
//     </mm:act>
//   </mm:acts>
//
// References are attributes, so a reader can follow them without knowing
// feature names. mm:feature stays for OPEN fields: anything on a
// proposition or act that is not part of the built-in shape (or does not
// have the built-in type) is written as a feature, so the mapping is
// lossless for every annotation, well-formed or not.

import {
  INTERPRETATION_TYPE, GROUNDING_ACT_TYPE,
  FEATURE_SOURCE, FEATURE_NAME, FEATURE_TERM, FEATURE_LABEL, FEATURE_EPISTEMIC_STATUS,
  FEATURE_TARGET, FEATURE_PARTICIPANT, FEATURE_ACT, FEATURE_STANCE, FEATURE_EVIDENCE, FEATURE_REPLACES, FEATURE_SAID,
} from '@mumo/core'
import type { CdataSections } from './cdata.js'

type Rec = Record<string, unknown>

/** feature name → attribute name, for string-valued built-in fields. */
const PROPOSITION_ATTRS: ReadonlyArray<readonly [string, string]> = [
  [FEATURE_NAME, 'name'], [FEATURE_LABEL, 'label'], [FEATURE_EPISTEMIC_STATUS, 'status'],
]
const ACT_ATTRS: ReadonlyArray<readonly [string, string]> = [
  [FEATURE_TARGET, 'target'], [FEATURE_PARTICIPANT, 'participant'], [FEATURE_ACT, 'type'],
  [FEATURE_STANCE, 'stance'], [FEATURE_REPLACES, 'replaces'], [FEATURE_SAID, 'said'],
]

export const isLogicType = (type: string): boolean => type === INTERPRETATION_TYPE || type === GROUNDING_ACT_TYPE

/** XML normalizes whitespace in attribute values; such strings stay features. */
const attributeSafe = (value: unknown): value is string => typeof value === 'string' && !/[\n\r\t]/.test(value)

export interface LogicElement { tag: 'mm:proposition' | 'mm:act'; el: Rec }

/** Encode one proposition/act. `anchors` and `features` are the caller's
 *  generic encoders (the same ones mm:annotation uses). */
export function logicToMM(
  annotation: { id: string; type: string; features: Record<string, unknown> },
  anchorElems: Rec[],
  featureElems: (features: Record<string, unknown>, skip: ReadonlySet<string>) => Rec[],
  cdata: CdataSections,
): LogicElement {
  const isAct = annotation.type === GROUNDING_ACT_TYPE
  const el: Rec = { '@_id': annotation.id }
  const typed = new Set<string>()
  for (const [feature, attribute] of isAct ? ACT_ATTRS : PROPOSITION_ATTRS) {
    const value = annotation.features[feature]
    if (!attributeSafe(value)) continue
    el[`@_${attribute}`] = value
    typed.add(feature)
  }
  if (anchorElems.length > 0) el['mm:anchor'] = anchorElems
  if (isAct) {
    const evidence = annotation.features[FEATURE_EVIDENCE]
    if (Array.isArray(evidence) && evidence.length > 0 && evidence.every(attributeSafe)) {
      el['mm:evidence'] = evidence.map(ref => ({ '@_ref': ref }))
      typed.add(FEATURE_EVIDENCE)
    }
  } else {
    const source = annotation.features[FEATURE_SOURCE]
    if (typeof source === 'string') { el['mm:source'] = { '#text': cdata.hold(source) }; typed.add(FEATURE_SOURCE) }
    const term = annotation.features[FEATURE_TERM]
    if (typeof term === 'object' && term !== null) { el['mm:term'] = { '#text': cdata.hold(JSON.stringify(term)) }; typed.add(FEATURE_TERM) }
  }
  const open = featureElems(annotation.features, typed)
  if (open.length > 0) el['mm:feature'] = open
  return { tag: isAct ? 'mm:act' : 'mm:proposition', el }
}

const attr = (el: Rec, name: string): string | undefined => {
  const value = el[`@_${name}`]
  return typeof value === 'string' ? value : undefined
}

const textOf = (node: unknown): string | undefined => {
  if (typeof node === 'string') return node
  if (typeof node === 'object' && node !== null) {
    const text = (node as Rec)['#text']
    return typeof text === 'string' ? text : typeof text === 'number' || typeof text === 'boolean' ? String(text) : ''
  }
  return undefined
}

/** Decode one mm:proposition / mm:act into its annotation type and feature
 *  bag. `open` is the element's already-parsed mm:feature bag. */
export function logicFromMM(
  tag: 'mm:proposition' | 'mm:act', el: Rec, open: Record<string, unknown>,
): { type: string; features: Record<string, unknown> } {
  const isAct = tag === 'mm:act'
  const features: Record<string, unknown> = {}
  for (const [feature, attribute] of isAct ? ACT_ATTRS : PROPOSITION_ATTRS) {
    const value = attr(el, attribute)
    if (value !== undefined) features[feature] = value
  }
  if (isAct) {
    const evidence = ((el['mm:evidence'] ?? []) as Rec[]).flatMap(item => {
      const ref = attr(item, 'ref')
      return ref === undefined ? [] : [ref]
    })
    if (evidence.length > 0) features[FEATURE_EVIDENCE] = evidence
  } else {
    if ('mm:source' in el) features[FEATURE_SOURCE] = textOf(el['mm:source']) ?? ''
    const term = textOf(el['mm:term'])
    if (term !== undefined) {
      try { features[FEATURE_TERM] = JSON.parse(term) } catch { /* unreadable term: the source remains */ }
    }
  }
  return { type: isAct ? GROUNDING_ACT_TYPE : INTERPRETATION_TYPE, features: { ...features, ...open } }
}
