import type { AnnotationJSON, EventArgumentSlot, EventSchema, RelationJSON, ID, PMNode } from '@mumo/core'
import { argRelationName, RESERVED_EVENT_FEATURE_KEYS } from '@mumo/core'
import type { MumoPlugin, PluginContext, StateLane, Diagnostic } from '@mumo/plugin-api'
import { PLUGIN_API_VERSION, playheadToolPanel } from '@mumo/plugin-api'
import { ensureStatePanelStyle } from './panel-style.js'
import {
  runStateMachine,
  type StateMachineDefinition,
  type StateMachineEvent,
  type StateMachineInput,
  type StateValue,
  type StateValueType,
} from './engine.js'
import {
  createStateMachineRegistry, STATE_MACHINES_SERVICE,
  type RegisteredStateMachine, type StateMachinesService,
} from './registry.js'
import {
  STATE_ASSERTION_TYPE,
  anchorTime,
  collectStateAssertions,
  validateStateAssertionIds,
} from './assertions.js'
import {
  renderStatePanel,
  renderStateMachineDisplay,
  renderEntityButtonWidget,
  resetDisplayState,
  type StateMachineView,
} from './panel.js'

export { runStateMachine } from './engine.js'
export { codeStateMachineDefinition, codeStateMachinePlugin, STATE_MACHINES_SERVICE } from './registry.js'
export type { CodeStateMachine, RegisteredStateMachine, StateMachinesService } from './registry.js'
export type {
  StateValue,
  StateValueType,
  StateMachineInput,
  StateAssignment,
  StateTransition,
  StateMachineDefinition,
  StateMachineEvent,
  StateMachineRun,
} from './engine.js'
export {
  STATE_ASSERTION_TYPE,
  collectStateAssertions,
  validateStateAssertionIds,
  applyStateAssertion,
} from './assertions.js'
export type { StateAssertion } from './assertions.js'
export { renderStatePanel, renderStateMachineDisplay, renderEntityButtonWidget, labelAt } from './panel.js'
export type { StateMachineView, StatePanelInput, StateMachineDisplayInput } from './panel.js'

// Events — their `arg:` relations, reserved features and argument slots —
// are core vocabulary (packages/core/src/symbolic.ts); this plugin is one
// reader of it.
const argumentNameOf = argRelationName

export type PredicateSlot = EventArgumentSlot

export interface PredicateSchema {
  slots: PredicateSlot[]
}

export interface StateMachinesConfig {
  version: 1
  stateMachines: Record<string, StateMachineDefinition>
  views?: Record<string, StateMachineView>
  predicates?: Record<string, PredicateSchema>
}

export const STATE_MACHINES_PLUGIN_ID = 'state-machines'

const predicateOf = (annotation: AnnotationJSON): string => {
  const predicate = annotation.features['predicate']
  return typeof predicate === 'string' ? predicate : annotation.type
}

const matchesInput = (annotation: AnnotationJSON, predicate: string, input: StateMachineInput): boolean => {
  const hasTierSelector = (input.tierIds?.length ?? 0) > 0
  const hasPredicateSelector = (input.predicates?.length ?? 0) > 0
  if (!hasTierSelector && !hasPredicateSelector) return false
  const tierMatches = !hasTierSelector ||
    (typeof annotation.features['tierId'] === 'string' && input.tierIds!.includes(annotation.features['tierId']))
  const predicateMatches = !hasPredicateSelector || input.predicates!.includes(predicate)
  return tierMatches && predicateMatches
}

/** Build the event stream for one StateMachine. Entity arguments remain IDs. */
export function collectStateMachineEvents(
  annotations: AnnotationJSON[],
  relations: RelationJSON[],
  input: StateMachineInput,
  documentPositionByAnnotationId: ReadonlyMap<ID, number> = new Map(),
): StateMachineEvent[] {
  const linkedArgs = new Map<ID, Record<string, ID>>()
  const sortedRelations = [...relations].sort((left, right) => left.id.localeCompare(right.id))
  for (const relation of sortedRelations) {
    const argumentName = argumentNameOf(relation.type)
    if (argumentName === null) continue
    const args = linkedArgs.get(relation.source) ?? {}
    args[argumentName] = relation.target
    linkedArgs.set(relation.source, args)
  }

  const events: StateMachineEvent[] = []
  for (const annotation of annotations) {
    if (annotation.type === STATE_ASSERTION_TYPE) continue
    const time = anchorTime(annotation.anchors)
    if (time === null) continue
    const predicate = predicateOf(annotation)
    if (!matchesInput(annotation, predicate, input)) continue
    const literalArgs = Object.fromEntries(Object.entries(annotation.features).filter(([key, value]) =>
      !RESERVED_EVENT_FEATURE_KEYS.has(key) && value !== undefined))
    const speaker = typeof annotation.features['participant'] === 'string'
      ? { speaker: annotation.features['participant'] }
      : {}
    const documentPosition = documentPositionByAnnotationId.get(annotation.id)
    events.push({
      predicate,
      args: { ...literalArgs, ...(linkedArgs.get(annotation.id) ?? {}), ...speaker },
      time,
      annotationId: annotation.id,
      ...(documentPosition === undefined ? {} : { documentPosition }),
    })
  }
  return events
}

/** Resolve transcript order without persisting it in annotations. Time is
 * still primary; this map only gives equal-time events a human-visible tie
 * break before the final stable-ID fallback. */
export function annotationDocumentPositions(
  doc: PMNode,
  annotations: AnnotationJSON[],
): Map<ID, number> {
  const positionByRecordId = new Map<ID, number>()
  const positionByMarkId = new Map<ID, number>()
  doc.descendants?.((node, position) => {
    const nodeId = node.attrs['id']
    if (typeof nodeId === 'string' && !positionByRecordId.has(nodeId)) positionByRecordId.set(nodeId, position)
    for (const mark of node.marks ?? []) {
      if (mark.type.name !== 'annotation') continue
      const markId = mark.attrs['id']
      if (typeof markId === 'string') {
        const current = positionByMarkId.get(markId)
        if (current === undefined || position < current) positionByMarkId.set(markId, position)
      }
    }
    return true
  })

  const result = new Map<ID, number>()
  for (const annotation of annotations) {
    const candidates: number[] = []
    for (const anchor of annotation.anchors) {
      if (anchor.type === 'mark') candidates.push(positionByMarkId.get(anchor.markId) ?? Number.MAX_SAFE_INTEGER)
      else if (anchor.type === 'token') candidates.push(positionByRecordId.get(anchor.tokenId) ?? Number.MAX_SAFE_INTEGER)
      else if (anchor.type === 'block') candidates.push(positionByRecordId.get(anchor.blockId) ?? Number.MAX_SAFE_INTEGER)
      else if (anchor.type === 'utterance') candidates.push(positionByRecordId.get(anchor.uttId) ?? Number.MAX_SAFE_INTEGER)
      else if (anchor.type === 'word-range') candidates.push(positionByRecordId.get(anchor.fromWordId) ?? Number.MAX_SAFE_INTEGER)
    }
    for (const key of ['tokenNodeId', 'blockNodeId', 'utteranceId'] as const) {
      const id = annotation.features[key]
      if (typeof id === 'string') candidates.push(positionByRecordId.get(id) ?? Number.MAX_SAFE_INTEGER)
    }
    const position = Math.min(...candidates)
    if (Number.isFinite(position) && position !== Number.MAX_SAFE_INTEGER) result.set(annotation.id, position)
  }
  return result
}

type RegisteredMachines = ReadonlyMap<string, RegisteredStateMachine>
const NONE_REGISTERED: RegisteredMachines = new Map()

/** Every StateMachine in play: the document's configured ones plus those a
 *  plugin registered in code (code wins an id clash — it is the one running). */
export function allStateMachines(
  config: StateMachinesConfig | undefined, registered: RegisteredMachines = NONE_REGISTERED,
): Record<string, StateMachineDefinition> {
  return {
    ...(config?.stateMachines ?? {}),
    ...Object.fromEntries([...registered].map(([id, machine]) => [id, machine.definition])),
  }
}

/** What event this annotation is: any time-anchored annotation is one, named
 *  by its predicate; the document's predicate schemas give its entity
 *  arguments, and the machines that respond to it give its literal values.
 *  Null for an annotation with no moment. */
export function eventSchemaFor(
  annotation: AnnotationJSON, config: StateMachinesConfig | undefined, registered: RegisteredMachines = NONE_REGISTERED,
): EventSchema | null {
  if (anchorTime(annotation.anchors) === null) return null
  const name = predicateOf(annotation)
  return { name, slots: config?.predicates?.[name]?.slots ?? [], values: eventValueSlots(config, name, registered) }
}

export interface StateMachineAction {
  predicate: string
  args: Array<{ name: string; type: StateValueType }>
}

/** The actions a StateMachine responds to, with the values each carries —
 *  the machine IS the event vocabulary. Values come from a transition's
 *  declared `args` and from what its `set` reads via `eventArg` (typed by
 *  the variable fed). */
export function stateMachineActions(definition: StateMachineDefinition): StateMachineAction[] {
  const byPredicate = new Map<string, Map<string, StateValueType>>()
  for (const transition of definition.transitions) {
    const args = byPredicate.get(transition.on) ?? new Map<string, StateValueType>()
    byPredicate.set(transition.on, args)
    for (const [name, type] of Object.entries(transition.args ?? {})) if (!args.has(name)) args.set(name, type)
    for (const [variable, source] of Object.entries(transition.set)) {
      if (typeof source !== 'object' || args.has(source.eventArg)) continue
      const initial = definition.initial[variable]
      if (initial !== undefined) args.set(source.eventArg, typeof initial as StateValueType)
    }
  }
  return [...byPredicate].map(([predicate, args]) => ({
    predicate, args: [...args].map(([name, type]) => ({ name, type })),
  }))
}

/** The literal values a predicate is expected to carry across every machine. */
export function eventValueSlots(
  config: StateMachinesConfig | undefined,
  predicate: string,
  registered: RegisteredMachines = NONE_REGISTERED,
): Array<{ name: string; type: StateValueType }> {
  const slots = new Map<string, StateValueType>()
  for (const definition of Object.values(allStateMachines(config, registered))) {
    for (const action of stateMachineActions(definition)) {
      if (action.predicate !== predicate) continue
      for (const arg of action.args) if (!slots.has(arg.name)) slots.set(arg.name, arg.type)
    }
  }
  return [...slots].map(([name, type]) => ({ name, type }))
}

/** Where the plugin's writes go: read through the store, write through the
 *  contract's mode-aware API (so suggest mode sees them). */
export type StateMachineWriter = Pick<PluginContext, 'store' | 'write'>

/** Record that an action happened: one event annotation at a moment,
 *  carrying the action's values. It goes on the machine's first input tier
 *  when it selects by tier (so it shows on the timeline); otherwise it is
 *  untiered and lives in the State log. Returns the event's id. */
export function recordStateMachineEvent(
  writer: StateMachineWriter, definition: StateMachineDefinition,
  predicate: string, values: Record<string, StateValue>, atSeconds: number,
): ID {
  const tierId = definition.input.tierIds?.[0]
  const features = Object.fromEntries(Object.entries(values).filter(([key]) => !RESERVED_EVENT_FEATURE_KEYS.has(key)))
  return writer.write.add(
    predicate,
    [{ type: 'time', start: atSeconds, end: atSeconds }],
    { ...features, ...(tierId ? { tierId } : {}) },
  )
}

export function validatePredicates(
  events: StateMachineEvent[],
  predicates: Record<string, PredicateSchema> = {},
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  for (const event of events) {
    const schema = predicates[event.predicate]
    if (!schema) continue
    const slotNames = new Set(schema.slots.map(slot => slot.name))
    for (const slot of schema.slots) {
      if (slot.required && !(slot.name in event.args)) diagnostics.push({
        severity: 'warning', annId: event.annotationId, atSeconds: event.time,
        message: `${event.predicate}: missing required argument '${slot.name}'`,
      })
    }
    for (const argument of Object.keys(event.args)) {
      if (!slotNames.has(argument)) diagnostics.push({
        severity: 'warning', annId: event.annotationId, atSeconds: event.time,
        message: `${event.predicate}: unexpected argument '${argument}'`,
      })
    }
  }
  return diagnostics
}

/** Tier that shows pins on the timeline, when the document has one. */
export const STATE_ASSERTION_TIER_NAME = 'state-assertions'

/** Pin one variable of one StateMachine to an observed value at a moment:
 *  writes a state assertion (merging into an existing pin for the same
 *  machine at the same instant, so "buf and lastKey, both at 1:12" is one
 *  annotation). Returns the assertion's id. */
export function pinState(
  writer: StateMachineWriter, stateMachineId: string, variable: string, value: StateValue, atSeconds: number,
): ID {
  const { store, write } = writer
  const existing = store.allAnnotations().find(annotation =>
    annotation.type === STATE_ASSERTION_TYPE
    && annotation.features['stateMachineId'] === stateMachineId
    && anchorTime(annotation.anchors) === atSeconds)
  if (existing) {
    const previous = existing.features['values']
    const values = { ...(typeof previous === 'object' && previous !== null ? previous : {}), [variable]: value }
    write.update(existing.id, { features: { values } })
    return existing.id
  }
  const tier = store.allTiers().find(candidate => candidate.name === STATE_ASSERTION_TIER_NAME)
  return write.add(
    STATE_ASSERTION_TYPE,
    [{ type: 'time', start: atSeconds, end: atSeconds }],
    { stateMachineId, values: { [variable]: value }, ...(tier ? { tierId: tier.id } : {}) },
  )
}

export function stateMachinesPlugin(): MumoPlugin {
  return {
    id: STATE_MACHINES_PLUGIN_ID,
    apiVersion: PLUGIN_API_VERSION,
    name: 'StateMachines',
    version: '1.0.0',
    activate(context: PluginContext) {
      let lanes: StateLane[] = []
      let views: StateMachinesConfig['views'] = {}
      let active = false
      let actorByAnnId = new Map<ID, string>()
      let eventByAnnId = new Map<ID, { predicate: string; args: Record<string, unknown> }>()
      let entityNameById = new Map<ID, string>()
      let documentPositionByAnnotationId = new Map<ID, number>()
      let actions: Record<string, StateMachineAction[]> = {}
      // Machines other plugins define in code, for THIS document.
      const registry = createStateMachineRegistry(() => { recompute(); context.ui.refresh() })

      // StateMachines are defined in code (a plugin) or carried as config by
      // a document; the app has no machine editor — it shows and records.
      context.ui.registerToolPanel(playheadToolPanel(context, {
        id: 'state',
        title: 'State',
        order: 90,
        when: () => active,
        render: (element, atSeconds) => {
          // One box of our own inside the tab, kept across redraws.
          let box = element.querySelector<HTMLElement>(':scope > .machines-panel')
          if (!box) {
            ensureStatePanelStyle(element.ownerDocument)
            box = element.ownerDocument.createElement('div')
            box.className = 'machines-panel'
            element.replaceChildren(box)
          }
          renderStatePanel(box, {
            lanes, atSeconds, actorByAnnId, eventByAnnId, entityNameById, seek: time => context.time.seek(time),
            pin: (machineId, variable, value, time) => { pinState(context, machineId, variable, value, time) },
            actions,
            record: (machineId, predicate, values, time) => {
              const definition = allStateMachines(context.config.get<StateMachinesConfig>(), registry.machines())[machineId]
              if (definition) recordStateMachineEvent(context, definition, predicate, values, time)
            },
            // Removable from the log: pins, and events with no tier (nothing
            // on the timeline to delete them from).
            canRemove: annotationId => context.store.getAnnotation(annotationId)?.features['tierId'] === undefined,
            remove: annotationId => { context.write.remove(annotationId) },
          })
        },
      }))
      context.ui.registerDisplayPanel({
        id: 'state-machines-display',
        title: 'Display',
        when: () => active && Object.values(views ?? {}).some(view => view.kind !== 'table'),
        render: (element, atSeconds) => renderStateMachineDisplay(element, {
          lanes, atSeconds, views: views ?? {},
        }),
      })

      const recompute = () => {
        const config = context.config.get<StateMachinesConfig>()
        const stateMachines = allStateMachines(config, registry.machines())
        active = Object.keys(stateMachines).length > 0
        actions = Object.fromEntries(Object.entries(stateMachines).map(([id, definition]) => [id, stateMachineActions(definition)]))
        if (!active) {
          lanes = []
          views = {}
          actorByAnnId = new Map()
          eventByAnnId = new Map()
          context.diagnostics.set([])
          return
        }

        views = {
          ...(config?.views ?? {}),
          ...Object.fromEntries([...registry.machines()].flatMap(([id, machine]) => machine.view ? [[id, machine.view]] : [])),
        }
        const annotations = context.store.allAnnotations()
        const relations = context.store.allRelations()
        entityNameById = new Map(context.store.allEntities().map(entity => [entity.id, entity.name]))
        // Default actor for an event = its tier's PARTICIPANT attribute
        // (e.g. button_press → ACT) — the same convention the Logic panel's
        // conduct ratification uses; an explicit args.speaker still wins.
        const tierParticipantByTierId = new Map(context.store.allTiers()
          .flatMap(tier => tier.participant ? [[tier.id, tier.participant] as const] : []))
        const tierIdByAnnId = new Map(annotations.flatMap(annotation => {
          const tierId = annotation.features['tierId']
          return typeof tierId === 'string' ? [[annotation.id, tierId] as const] : []
        }))
        const diagnostics = validateStateAssertionIds(annotations, new Set(Object.keys(stateMachines)))
        const nextLanes: StateLane[] = []
        actorByAnnId = new Map()
        eventByAnnId = new Map()
        const eventHorizon = annotations.reduce((latest, annotation) => {
          const time = anchorTime(annotation.anchors)
          return time === null ? latest : Math.max(latest, time)
        }, 0)
        const mediaDuration = context.time.duration?.() ?? 0
        const endTime = mediaDuration > 0 ? mediaDuration : eventHorizon + 1

        for (const [stateMachineId, definition] of Object.entries(stateMachines)) {
          if ((definition.input.tierIds?.length ?? 0) === 0 && (definition.input.predicates?.length ?? 0) === 0) {
            diagnostics.push({
              severity: 'warning',
              message: `${definition.name}: select at least one input tier or predicate`,
            })
          }
          const events = collectStateMachineEvents(annotations, relations, definition.input, documentPositionByAnnotationId)
          diagnostics.push(...validatePredicates(events, config?.predicates ?? {}))
          for (const event of events) {
            eventByAnnId.set(event.annotationId, { predicate: event.predicate, args: event.args })
            if (typeof event.args['speaker'] === 'string') {
              actorByAnnId.set(event.annotationId, event.args['speaker'])
            } else {
              const tierId = tierIdByAnnId.get(event.annotationId)
              const tierParticipant = tierId === undefined ? undefined : tierParticipantByTierId.get(tierId)
              if (tierParticipant) actorByAnnId.set(event.annotationId, tierParticipant)
            }
          }
          const run = runStateMachine(
            definition,
            events,
            endTime,
            collectStateAssertions(annotations, stateMachineId, documentPositionByAnnotationId),
          )
          diagnostics.push(...run.diagnostics)
          for (const variable of definition.lanes ?? Object.keys(definition.initial)) {
            const segments = run.segments.get(variable)
            if (segments) nextLanes.push({
              id: `${stateMachineId}.${variable}`,
              label: `${definition.name}.${variable}`,
              segments,
            })
          }
        }
        lanes = nextLanes
        context.diagnostics.set(diagnostics)
      }

      recompute()
      context.onDocumentChange((doc: PMNode) => {
        documentPositionByAnnotationId = annotationDocumentPositions(doc, context.store.allAnnotations())
        recompute()
      })
      context.services.provide(STATE_MACHINES_SERVICE, { register: (id, machine) => registry.register(id, machine) } satisfies StateMachinesService)
      context.ui.registerEventSchemaProvider(annotation =>
        eventSchemaFor(annotation, context.config.get<StateMachinesConfig>(), registry.machines()))
      context.ui.registerLaneProvider(() => lanes)
      context.ui.registerEntityRenderer((entity, element) => {
        const keypad = Object.values(views ?? {}).find(
          (view): view is Extract<StateMachineView, { kind: 'keypad' }> => view.kind === 'keypad',
        )
        if (!keypad) return false
        const widget = renderEntityButtonWidget(element.ownerDocument, entity, keypad)
        if (!widget) return false
        element.replaceChildren(widget)
        return true
      })
      context.onStoreChange(recompute)
      const stopDuration = context.time.onDurationChange?.(recompute)
      return () => {
        stopDuration?.()
        resetDisplayState()
      }
    },
  }
}
