// Writes and reads annotation sections: the elements a plugin describes for
// its own annotation types (see AnnotationSection in @mumo/core). The
// serializer knows nothing about what the annotations mean — it is handed
// the descriptions by whoever calls it.

import type { AnnotationElement, AnnotationSection } from '@mumo/core'
import type { CdataSections } from './cdata.js'

type Rec = Record<string, unknown>

const mm = (name: string): string => `mm:${name}`

/** XML normalizes whitespace in attribute values; such strings stay features. */
const attributeSafe = (value: unknown): value is string => typeof value === 'string' && !/[\n\r\t]/.test(value)

/** The parser gives one child as a value and several as an array. */
const list = (value: unknown): unknown[] => value === undefined ? [] : Array.isArray(value) ? value : [value]

const pairs = (map: Readonly<Record<string, string>> | undefined): Array<[string, string]> => Object.entries(map ?? {})

/** The described element for an annotation type, if a section has one. */
export function elementForType(sections: readonly AnnotationSection[], type: string): AnnotationElement | undefined {
  for (const section of sections) {
    const element = section.elements.find(candidate => candidate.type === type)
    if (element) return element
  }
  return undefined
}

/** Encode one annotation as its element. `anchorElems` and `featureElems`
 *  are the caller's generic encoders (the ones mm:annotation uses). */
export function annotationToElement(
  element: AnnotationElement,
  annotation: { id: string; features: Record<string, unknown> },
  anchorElems: Rec[],
  featureElems: (features: Record<string, unknown>, skip: ReadonlySet<string>) => Rec[],
  cdata: CdataSections,
): Rec {
  const el: Rec = { '@_id': annotation.id }
  const written = new Set<string>()
  for (const [feature, attribute] of pairs(element.attributes)) {
    const value = annotation.features[feature]
    if (!attributeSafe(value)) continue
    el[`@_${attribute}`] = value
    written.add(feature)
  }
  if (anchorElems.length > 0) el['mm:anchor'] = anchorElems
  for (const [feature, child] of pairs(element.text)) {
    const value = annotation.features[feature]
    if (typeof value !== 'string') continue
    el[mm(child)] = { '#text': cdata.hold(value) }
    written.add(feature)
  }
  for (const [feature, child] of pairs(element.json)) {
    const value = annotation.features[feature]
    if (typeof value !== 'object' || value === null) continue
    el[mm(child)] = { '#text': cdata.hold(JSON.stringify(value)) }
    written.add(feature)
  }
  for (const [feature, child] of pairs(element.refs)) {
    const value = annotation.features[feature]
    if (!Array.isArray(value) || value.length === 0 || !value.every(attributeSafe)) continue
    el[mm(child)] = value.map(ref => ({ '@_ref': ref }))
    written.add(feature)
  }
  const open = featureElems(annotation.features, written)
  if (open.length > 0) el['mm:feature'] = open
  return el
}

const textOf = (node: unknown): string | undefined => {
  if (typeof node === 'string') return node
  if (typeof node === 'number' || typeof node === 'boolean') return String(node)
  if (typeof node === 'object' && node !== null) {
    const text = (node as Rec)['#text']
    return typeof text === 'string' ? text : typeof text === 'number' || typeof text === 'boolean' ? String(text) : ''
  }
  return undefined
}

/** Decode one element into its feature bag. `open` is the element's
 *  already-parsed mm:feature bag; what it holds wins. */
export function featuresFromElement(element: AnnotationElement, el: Rec, open: Record<string, unknown>): Record<string, unknown> {
  const features: Record<string, unknown> = {}
  for (const [feature, attribute] of pairs(element.attributes)) {
    const value = el[`@_${attribute}`]
    if (typeof value === 'string') features[feature] = value
  }
  for (const [feature, child] of pairs(element.refs)) {
    const refs = list(el[mm(child)]).flatMap(item => {
      const ref = typeof item === 'object' && item !== null ? (item as Rec)['@_ref'] : undefined
      return typeof ref === 'string' ? [ref] : []
    })
    if (refs.length > 0) features[feature] = refs
  }
  for (const [feature, child] of pairs(element.text)) {
    if (mm(child) in el) features[feature] = textOf(list(el[mm(child)])[0]) ?? ''
  }
  for (const [feature, child] of pairs(element.json)) {
    const text = textOf(list(el[mm(child)])[0])
    if (text === undefined) continue
    try { features[feature] = JSON.parse(text) } catch { /* unreadable: the other fields remain */ }
  }
  return { ...features, ...open }
}

/** Every described element found in `parent` — a section's groups when
 *  `grouped`, or the elements directly (as a suggestion holds one). */
export function elementsIn(
  sections: readonly AnnotationSection[], parent: Rec, grouped: boolean,
): Array<{ element: AnnotationElement; el: Rec }> {
  const found: Array<{ element: AnnotationElement; el: Rec }> = []
  for (const section of sections) {
    const holders = grouped ? list(parent[mm(section.name)]) : [parent]
    for (const element of section.elements) {
      for (const holder of holders) {
        if (typeof holder !== 'object' || holder === null) continue
        const groups = grouped ? list((holder as Rec)[mm(element.group)]) : [holder]
        for (const group of groups) {
          if (typeof group !== 'object' || group === null) continue
          for (const el of list((group as Rec)[mm(element.tag)])) {
            if (typeof el === 'object' && el !== null) found.push({ element, el: el as Rec })
          }
        }
      }
    }
  }
  return found
}
