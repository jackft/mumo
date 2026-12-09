// StateMachines defined in CODE (another plugin) rather than in the
// document's config. A code-defined machine can compute its next state with
// a function (`apply`), so consequences are derived instead of hand-coded: a
// keypad's display follows from its presses. Registered machines run through
// the same fold and the same panels as configured ones; they are never
// persisted — the plugin file is the definition.
//
// Registration goes through the plugin contract: the state-machines plugin
// PROVIDES a service, other plugins USE it (see codeStateMachinePlugin for
// the whole pattern). Each activation has its own registry, so two open
// documents never share machines.

import type { MumoPlugin, Unsub } from '@mumo/plugin-api'
import { PLUGIN_API_VERSION } from '@mumo/plugin-api'
import type { StateMachineDefinition, StateTransition } from './engine.js'
import type { StateMachineView } from './panel.js'

/** What a plugin writes: like a StateMachineDefinition, but `input` defaults
 *  to "the predicates my transitions name" and `set` is optional when
 *  `apply` does the work. */
export interface CodeStateMachine {
  name: string
  input?: StateMachineDefinition['input']
  initial: StateMachineDefinition['initial']
  transitions: Array<Omit<StateTransition, 'set'> & { set?: StateTransition['set'] }>
  lanes?: string[]
  view?: StateMachineView
}

export interface RegisteredStateMachine { definition: StateMachineDefinition; view?: StateMachineView }

/** The name the state-machines plugin provides its service under. */
export const STATE_MACHINES_SERVICE = 'state-machines'

/** What other plugins get from `ctx.services.use(STATE_MACHINES_SERVICE, …)`. */
export interface StateMachinesService {
  /** Register (or replace) a code-defined StateMachine. Returns its unregister. */
  register(id: string, machine: CodeStateMachine): Unsub
}

export interface StateMachineRegistry extends StateMachinesService {
  machines(): ReadonlyMap<string, RegisteredStateMachine>
}

/** A code-defined machine as the definition the engine runs. */
export function codeStateMachineDefinition(machine: CodeStateMachine): StateMachineDefinition {
  const transitions = machine.transitions.map(transition => ({ ...transition, set: transition.set ?? {} }))
  return {
    name: machine.name,
    input: machine.input ?? { predicates: [...new Set(transitions.map(transition => transition.on))] },
    initial: machine.initial,
    transitions,
    ...(machine.lanes ? { lanes: machine.lanes } : {}),
  }
}

export function createStateMachineRegistry(onChange: () => void): StateMachineRegistry {
  const registered = new Map<string, RegisteredStateMachine>()
  return {
    machines: () => registered,
    register(id, machine) {
      const entry: RegisteredStateMachine = {
        definition: codeStateMachineDefinition(machine),
        ...(machine.view ? { view: machine.view } : {}),
      }
      registered.set(id, entry)
      onChange()
      return () => {
        if (registered.get(id) !== entry) return
        registered.delete(id)
        onChange()
      }
    },
  }
}

/** A plugin whose whole job is to define one StateMachine in code. It is
 *  also the pattern to copy: use the service, return what it gives back. */
export function codeStateMachinePlugin(id: string, machine: CodeStateMachine): MumoPlugin {
  return {
    id: `state-machine:${id}`,
    apiVersion: PLUGIN_API_VERSION,
    name: machine.name,
    activate(context) {
      context.services.use<StateMachinesService>(STATE_MACHINES_SERVICE, service => service.register(id, machine))
    },
  }
}
