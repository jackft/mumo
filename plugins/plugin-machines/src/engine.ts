import type { ID } from '@mumo/core'
import type { Diagnostic, StateSegment } from '@mumo/plugin-api'
import { applyStateAssertion, type StateAssertion } from './assertions.js'

export type StateValue = string | number | boolean

export interface StateMachineInput {
  /** At least one selector must be present. When both are present, both must match. */
  tierIds?: ID[]
  predicates?: string[]
}

export type StateAssignment = StateValue | { eventArg: string }

export interface StateTransition {
  on: string
  when?: Record<string, StateValue>
  set: Record<string, StateAssignment>
}

/** The only persisted StateMachine representation. */
export interface StateMachineDefinition {
  name: string
  input: StateMachineInput
  initial: Record<string, StateValue>
  transitions: StateTransition[]
  lanes?: string[]
}

export interface StateMachineEvent {
  predicate: string
  args: Record<string, unknown>
  time: number
  annotationId: ID
  /** Transcript/document position used only to break equal-time ties. */
  documentPosition?: number
}

export interface StateMachineRun {
  segments: Map<string, StateSegment[]>
  diagnostics: Diagnostic[]
}

export interface StateMachineRunOptions {
  /** Prefix of this definition in plugin config, for field-level diagnostics. */
  configPath?: string[]
}

const sameValueType = (left: StateValue, right: StateValue): boolean => typeof left === typeof right

/** Fold an ordered event/assertion stream through a StateMachine definition. */
export function runStateMachine(
  definition: StateMachineDefinition,
  events: StateMachineEvent[],
  endTime: number,
  assertions: StateAssertion[] = [],
  options: StateMachineRunOptions = {},
): StateMachineRun {
  const diagnostics: Diagnostic[] = []
  const state: Record<string, StateValue> = { ...definition.initial }
  const variables = Object.keys(definition.initial)
  const changes = new Map<string, Array<{ time: number; value: StateValue; causeAnnId?: ID }>>(
    variables.map(variable => [variable, [{ time: 0, value: state[variable]! }]]),
  )

  for (const [transitionIndex, transition] of definition.transitions.entries()) {
    for (const variable of Object.keys(transition.when ?? {})) {
      if (!(variable in state)) diagnostics.push({
        severity: 'error',
        message: `${definition.name}: transition '${transition.on}' guards unknown variable '${variable}'`,
        ...(options.configPath ? { configPath: [...options.configPath, 'transitions', String(transitionIndex), 'when', variable] } : {}),
      })
    }
    for (const variable of Object.keys(transition.set)) {
      if (!(variable in state)) diagnostics.push({
        severity: 'error',
        message: `${definition.name}: transition '${transition.on}' assigns unknown variable '${variable}'`,
        ...(options.configPath ? { configPath: [...options.configPath, 'transitions', String(transitionIndex), 'set', variable] } : {}),
      })
    }
  }

  type Item =
    | { time: number; documentPosition?: number; annotationId: ID; kind: 'event'; event: StateMachineEvent }
    | { time: number; documentPosition?: number; annotationId: ID; kind: 'assertion'; assertion: StateAssertion }

  const items: Item[] = [
    ...events.map(event => ({
      time: event.time, ...(event.documentPosition === undefined ? {} : { documentPosition: event.documentPosition }),
      annotationId: event.annotationId, kind: 'event' as const, event,
    })),
    ...assertions.map(assertion => ({
      time: assertion.time, ...(assertion.documentPosition === undefined ? {} : { documentPosition: assertion.documentPosition }),
      annotationId: assertion.annotationId, kind: 'assertion' as const, assertion,
    })),
  ]
  items.sort((a, b) => a.time - b.time ||
    (a.documentPosition ?? Number.MAX_SAFE_INTEGER) - (b.documentPosition ?? Number.MAX_SAFE_INTEGER) ||
    a.annotationId.localeCompare(b.annotationId))

  const recordChanges = (before: Record<string, StateValue>, time: number, causeAnnId: ID) => {
    for (const variable of variables) {
      if (state[variable] !== before[variable]) {
        changes.get(variable)!.push({ time, value: state[variable]!, causeAnnId })
      }
    }
  }

  for (const item of items) {
    const before = { ...state }
    if (item.kind === 'assertion') {
      const result = applyStateAssertion(state, item.assertion.values, definition.initial, definition.name)
      diagnostics.push(...result.diagnostics.map(diagnostic => ({
        ...diagnostic, atSeconds: item.time, annId: item.annotationId,
      })))
      Object.assign(state, result.state)
      recordChanges(before, item.time, item.annotationId)
      continue
    }

    const { event } = item
    const transition = definition.transitions.find(candidate =>
      candidate.on === event.predicate &&
      Object.entries(candidate.when ?? {}).every(([variable, value]) => state[variable] === value))
    if (!transition) continue

    for (const [variable, source] of Object.entries(transition.set)) {
      if (!(variable in state)) continue
      const value = typeof source === 'object' ? event.args[source.eventArg] : source
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        diagnostics.push({
          severity: 'warning', atSeconds: event.time, annId: event.annotationId,
          message: `${definition.name}: '${event.predicate}' has no scalar value for '${variable}'`,
        })
        continue
      }
      if (!sameValueType(definition.initial[variable]!, value)) {
        diagnostics.push({
          severity: 'error', atSeconds: event.time, annId: event.annotationId,
          message: `${definition.name}: '${event.predicate}' assigns the wrong value type to '${variable}'`,
        })
        continue
      }
      state[variable] = value
    }
    recordChanges(before, event.time, event.annotationId)
  }

  const horizon = Math.max(0, endTime)
  const segments = new Map<string, StateSegment[]>()
  for (const variable of variables) {
    const variableChanges = changes.get(variable)!
    segments.set(variable, variableChanges.map((change, index) => ({
      start: change.time,
      end: variableChanges[index + 1]?.time ?? horizon,
      label: String(change.value),
      value: change.value,
      ...(change.causeAnnId ? { causeAnnId: change.causeAnnId } : {}),
    })))
  }

  return { segments, diagnostics }
}
