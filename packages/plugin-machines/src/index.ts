// @mumo/plugin-machines — derived state over event annotations.
//
// There is no "event" annotation type, and no tier-binding config either —
// ANY tier annotation can be an event, created with the normal timeline
// tools exactly like any other annotation. Resolution is a pure function of
// the annotation's own data, with no document-level config connecting a
// tier to event semantics:
//
//   · name  = features.predicate ?? ann.type
//   · args  = every other (non-reserved) feature, as a literal value,
//             merged with any `arg:<name>(eventAnnId, entityId)` relation
//             (entity-linked args win over a same-named literal)
//
// `ann.type` alone is almost always the event name — a "coded-events" tier
// whose controlled vocabulary is report/ack/instruct needs nothing else.
// The `predicate` feature exists for the one real conflict: a bulk-imported
// log (e.g. a `button_press` tier) wants its `type` to stay the raw,
// human-readable value ("7", "4", "⌫" — also the timeline bar's label) while
// still naming a clean event ("press"); `predicate: "press"` carries that
// without disturbing what the bar shows.
//
// An event whose name matches no machine's `on` rule is simply never
// consumed — nothing to configure or forget, same cost as any other
// unmatched event.
//
// Config (this plugin's pluginData blob):
//   { version: 1, machines: {...}, views?: {...} }
// Derived state is recomputed on every change and never written back.

import type { AnchorJSON, AnnotationJSON, RelationJSON, ID, NamedRequiredSlot } from '@mumo/core'
import { argNameOf } from '@mumo/core'
import type { MumoPlugin, PluginContext, StateLane, Diagnostic } from '@mumo/plugin-api'
import { runMachine, type MachineConfig, type MachineEvent } from './engine.js'
import { renderStatePanel, type MachineView } from './panel.js'
import { buildEvalEnv, isDslMachine, runDslMachine, type DslMachineConfig } from './dsl.js'
import { collectStateAssertions, validateAssertionMachineIds } from './assertions.js'

export { runMachine } from './engine.js'
export type { MachineConfig, MachineEvent, TableRule, AssignSource, Scalar, MachineRun } from './engine.js'
export { renderStatePanel, labelAt } from './panel.js'
export type { MachineView, StatePanelInput } from './panel.js'
export { buildEvalEnv, isDslMachine, runDslMachine } from './dsl.js'
export type { DslMachineConfig } from './dsl.js'
export { collectStateAssertions, validateAssertionMachineIds, applyAssertionSet } from './assertions.js'
export type { StateAssertion } from './assertions.js'

/** A named, optionally typed argument hole. Shares `{name, required?}` with
 *  Pattern's `SlotSchemaJSON` (`NamedRequiredSlot`, @mumo/core) — the one
 *  genuine overlap; a predicate slot is filled by an entity, not an
 *  annotation, so `SlotSchemaJSON`'s `anchorKind`/`metrics`/rendering
 *  fields don't apply here and aren't inherited. A bare role NAME (what the
 *  original cut of this feature had) only catches typos; a slot also says
 *  *what kind of thing* fills it, which is what makes a role genuinely
 *  checkable and lets the picker suggest the right entities instead of
 *  every entity in the document. */
export interface PredicateSlot extends NamedRequiredSlot {
  /** Entity type this slot expects (matches EntityJSON.type). Omit to
   *  accept any entity type — the slot is still named, just untyped. */
  entityType?: string
}

/** A predicate's declared valence — its complete, named argument structure.
 *  The only piece standing between "events work" and "events are easy to
 *  get right": it says which slots an event of this kind has, and of what
 *  kind, so a typo'd role or a mis-typed entity shows up as a diagnostic
 *  instead of silently doing nothing, and the arg-linking UI can suggest
 *  slot names and matching entities instead of free text over everything.
 *
 *  Declaring a predicate is entirely optional and never required — a
 *  predicate with no entry here is fully unconstrained, so this never
 *  blocks authoring, only helps once a project's act inventory has settled.
 *  Declaring one DOES close its role set to exactly `slots` (an event using
 *  an undeclared role is flagged) — a predicate's valence is a complete
 *  structure, the way a function's parameter list is. */
export interface PredicateSchema {
  slots: PredicateSlot[]
}

export interface MachinesConfig {
  version: 1
  /** A machine is either table rules (MachineConfig) or DSL source
   *  (DslMachineConfig, @mumo/symbolic) — the table editor's natural output
   *  vs. a machine whose transitions need expressions a table can't
   *  express. Both fold the same event stream into the same lane shape. */
  machines: Record<string, MachineConfig | DslMachineConfig>
  /** Optional per-machine display in the State panel (default: table). */
  views?: Record<string, MachineView>
  /** Valence dictionary: predicate name → its argument roles. See PredicateSchema. */
  predicates?: Record<string, PredicateSchema>
}

export const MACHINES_PLUGIN_ID = 'machines'

function anchorTime(anchors: AnchorJSON[]): number | null {
  for (const a of anchors) if (a.type === 'time') return a.start
  return null
}

// Feature keys that never resolve into an event's args — either MMEAF's own
// structural bookkeeping, or one of this plugin's two reserved keys
// (`predicate` is the event-name override; `participant` becomes `speaker`
// explicitly, not a same-named literal arg).
const RESERVED_EVENT_FEATURE_KEYS = new Set([
  'tierId', 'parentAnnId', 'tokenNodeId', 'utteranceId', 'blockNodeId',
  'eafAnnotationId', 'cveRef', 'previousAnnId', 'predicate', 'participant',
])

/** The resolved predicate name for one annotation: `features.predicate`,
 *  falling back to `ann.type`. No tier binding, no document-level config —
 *  a pure function of the annotation's own data. Shared by `collectEvents`
 *  and `eventInfoForAnnotation` so "what event does this annotation become"
 *  has exactly one definition. */
function predicateNameOf(ann: AnnotationJSON): string {
  const override = ann.features['predicate']
  return typeof override === 'string' ? override : ann.type
}

/** The event stream visible to machines: every time-anchored annotation,
 *  named by `predicateNameOf`, with arguments from two merged sources —
 *  entity-linked `arg:<name>` relations, and any other (non-reserved)
 *  feature as a literal value. An event whose name matches no machine's
 *  `on` rule is simply never consumed downstream; nothing here filters by
 *  "interesting" names, so there's no config to keep in sync. Exported for
 *  tests. */
export function collectEvents(
  anns: AnnotationJSON[],
  relations: RelationJSON[] = [],
  entityNameById: Map<string, string> = new Map(),
): MachineEvent[] {
  const argsByAnnId = new Map<string, Record<string, unknown>>()
  for (const rel of relations) {
    const argName = argNameOf(rel.type)
    if (argName === null) continue
    const entityName = entityNameById.get(rel.target)
    if (entityName === undefined) continue
    const bag = argsByAnnId.get(rel.source) ?? {}
    bag[argName] = entityName
    argsByAnnId.set(rel.source, bag)
  }

  const out: MachineEvent[] = []
  for (const ann of anns) {
    const t = anchorTime(ann.anchors)
    if (t === null) continue
    const literalArgs = Object.fromEntries(
      Object.entries(ann.features).filter(([k, v]) => !RESERVED_EVENT_FEATURE_KEYS.has(k) && v !== undefined),
    )
    const linkedArgs = argsByAnnId.get(ann.id) ?? {}
    // Who performed this act, if coded — exposed as an ordinary resolved
    // arg (`speaker`) so a rule reads it exactly like any other argument:
    // `on report(speaker, obs) when speaker == "ACT" => ...`.
    const speakerArg = typeof ann.features['participant'] === 'string' ? { speaker: ann.features['participant'] } : {}
    out.push({ name: predicateNameOf(ann), args: { ...literalArgs, ...linkedArgs, ...speakerArg }, t, annId: ann.id })
  }
  return out
}

export interface EventInfo {
  /** The resolved predicate (event) name. */
  name: string
  /** Declared slots — [] if the predicate has no schema. */
  slots: PredicateSlot[]
}

/** Everything the UI needs to edit one annotation's event arguments: its
 *  resolved predicate name and declared slots, or null if the annotation
 *  has no time anchor (can't meaningfully be an event). A predicate with no
 *  declared schema still resolves — `slots` is just [], and the UI falls
 *  back to free-form "add argument". Never required for authoring to work;
 *  this only drives discoverability (autocomplete, required/typed hints). */
export function eventInfoForAnnotation(
  annId: ID,
  anns: AnnotationJSON[],
  predicates: Record<string, PredicateSchema> = {},
): EventInfo | null {
  const ann = anns.find(a => a.id === annId)
  if (!ann || anchorTime(ann.anchors) === null) return null
  const name = predicateNameOf(ann)
  return { name, slots: predicates[name]?.slots ?? [] }
}

/** Diagnostics for events whose arguments don't match their predicate's
 *  declared slots — a missing required slot, or a role outside the declared
 *  set. Undeclared predicates are unconstrained and never flagged. */
export function validatePredicates(
  events: MachineEvent[],
  predicates: Record<string, PredicateSchema> = {},
): Diagnostic[] {
  const diags: Diagnostic[] = []
  for (const ev of events) {
    const schema = predicates[ev.name]
    if (!schema) continue
    const bySlotName = new Map(schema.slots.map(s => [s.name, s]))
    for (const slot of schema.slots) {
      if (slot.required && !(slot.name in ev.args)) {
        diags.push({
          severity: 'warning', annId: ev.annId, atSeconds: ev.t,
          message: `${ev.name}: missing required argument '${slot.name}'`,
        })
      }
    }
    for (const role of Object.keys(ev.args)) {
      if (!bySlotName.has(role)) {
        diags.push({
          severity: 'warning', annId: ev.annId, atSeconds: ev.t,
          message: `${ev.name}: unexpected argument '${role}' — not declared for this predicate`,
        })
      }
    }
  }
  return diags
}

export function machinesPlugin(): MumoPlugin {
  return {
    id: MACHINES_PLUGIN_ID,
    name: 'State machines',
    activate(ctx: PluginContext) {
      let lanes: StateLane[] = []
      // The state inspector panel exists only while the document defines
      // machines, so plain-transcription documents show no symbolic UI.
      let views: MachinesConfig['views'] = {}
      let panelUnsub: (() => void) | null = null
      const ensurePanel = (on: boolean) => {
        if (on && !panelUnsub) {
          panelUnsub = ctx.ui.registerInspectorPanel({
            id: 'machines-state',
            title: 'State',
            render: (el, atSeconds) => renderStatePanel(el, {
              lanes, atSeconds, views: views ?? {}, seek: (t) => ctx.time.seek(t),
            }),
          })
        } else if (!on && panelUnsub) {
          panelUnsub(); panelUnsub = null
        }
      }

      const recompute = () => {
        const config = ctx.config.get<MachinesConfig>()
        if (!config?.machines || Object.keys(config.machines).length === 0) {
          lanes = []
          views = {}
          ensurePanel(false)
          ctx.diagnostics.set([])
          return
        }
        views = config.views ?? {}
        ensurePanel(true)
        const anns = ctx.store.allAnnotations()
        const entityNameById = new Map(ctx.store.allEntities().map(e => [e.id, e.name]))
        const events = collectEvents(anns, ctx.store.allRelations(), entityNameById)
        const endTime = events.reduce((m, e) => Math.max(m, e.t), 0) + 1
        const nextLanes: StateLane[] = []
        const diags = validatePredicates(events, config.predicates ?? {})
        diags.push(...validateAssertionMachineIds(anns, new Set(Object.keys(config.machines))))
        for (const [machineId, machine] of Object.entries(config.machines)) {
          const assertions = collectStateAssertions(anns, machineId)
          const run = isDslMachine(machine)
            ? runDslMachine(machine, events, endTime, buildEvalEnv(ctx.store), assertions)
            : runMachine(machine, events, endTime, assertions)
          diags.push(...run.diagnostics)
          const laneVars = machine.lanes ?? (isDslMachine(machine) ? [...run.segments.keys()] : Object.keys(machine.init))
          for (const varName of laneVars) {
            const segments = run.segments.get(varName)
            if (!segments) continue
            nextLanes.push({ id: `${machineId}.${varName}`, label: `${machine.name}.${varName}`, segments })
          }
        }
        lanes = nextLanes
        ctx.diagnostics.set(diags)
      }

      recompute()
      ctx.ui.registerLaneProvider(() => lanes)
      ctx.onStoreChange(recompute)
      ctx.config.onChange(recompute)
    },
  }
}
