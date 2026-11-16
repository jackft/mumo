import type { AnchorJSON, AnnotationJSON, ID } from '@mumo/core'
import type { Diagnostic } from '@mumo/plugin-api'
import type { StateValue } from './engine.js'

export const STATE_ASSERTION_TYPE = 'state-assertion'

export interface StateAssertion {
  time: number
  annotationId: ID
  values: Record<string, StateValue>
  documentPosition?: number
}

export function anchorTime(anchors: AnchorJSON[]): number | null {
  for (const anchor of anchors) if (anchor.type === 'time') return anchor.start
  return null
}

export function collectStateAssertions(
  annotations: AnnotationJSON[],
  stateMachineId: string,
  documentPositionByAnnotationId: ReadonlyMap<ID, number> = new Map(),
): StateAssertion[] {
  const assertions: StateAssertion[] = []
  for (const annotation of annotations) {
    if (annotation.type !== STATE_ASSERTION_TYPE) continue
    if (annotation.features['stateMachineId'] !== stateMachineId) continue
    const time = anchorTime(annotation.anchors)
    const rawValues = annotation.features['values']
    if (time === null || typeof rawValues !== 'object' || rawValues === null) continue
    const values = Object.fromEntries(Object.entries(rawValues).filter(([, value]) =>
      typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'))
    const documentPosition = documentPositionByAnnotationId.get(annotation.id)
    assertions.push({ time, annotationId: annotation.id, values, ...(documentPosition === undefined ? {} : { documentPosition }) })
  }
  return assertions
}

export function validateStateAssertionIds(
  annotations: AnnotationJSON[],
  knownStateMachineIds: Set<string>,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  for (const annotation of annotations) {
    if (annotation.type !== STATE_ASSERTION_TYPE) continue
    const stateMachineId = annotation.features['stateMachineId']
    if (typeof stateMachineId === 'string' && knownStateMachineIds.has(stateMachineId)) continue
    const time = anchorTime(annotation.anchors)
    diagnostics.push({
      severity: 'warning', annId: annotation.id, ...(time === null ? {} : { atSeconds: time }),
      message: `state assertion references unknown StateMachine '${String(stateMachineId)}'`,
    })
  }
  return diagnostics
}

export function applyStateAssertion(
  state: Record<string, StateValue>,
  values: Record<string, StateValue>,
  initial: Record<string, StateValue>,
  label: string,
): { state: Record<string, StateValue>; diagnostics: Diagnostic[] } {
  const next = { ...state }
  const diagnostics: Diagnostic[] = []
  for (const [variable, value] of Object.entries(values)) {
    if (!(variable in initial)) {
      diagnostics.push({ severity: 'error', message: `${label}: assertion sets unknown variable '${variable}'` })
    } else if (typeof value !== typeof initial[variable]) {
      diagnostics.push({ severity: 'error', message: `${label}: assertion sets the wrong value type for '${variable}'` })
    } else {
      next[variable] = value
    }
  }
  return { state: next, diagnostics }
}
