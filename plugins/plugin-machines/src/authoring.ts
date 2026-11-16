import type { TierDef } from '@mumo/core'
import type {
  StateMachineDefinition,
  StateMachinesConfig,
  StateValue,
} from './index.js'

export interface StateMachineAuthoringInput {
  config: StateMachinesConfig | undefined
  tiers: TierDef[]
  onChange(config: StateMachinesConfig): void
}

const clone = (config: StateMachinesConfig | undefined): StateMachinesConfig =>
  config ? structuredClone(config) : { version: 1, stateMachines: {} }

function uniqueName(base: string, names: Iterable<string>): string {
  const used = new Set(names)
  if (!used.has(base)) return base
  for (let index = 2; ; index++) if (!used.has(`${base}${index}`)) return `${base}${index}`
}

function parseValue(text: string, example: StateValue): StateValue {
  if (typeof example === 'boolean') return text.trim().toLowerCase() === 'true'
  if (typeof example === 'number') {
    const value = Number(text)
    return Number.isFinite(value) ? value : example
  }
  return text
}

function button(doc: Document, label: string, run: () => void, className = ''): HTMLButtonElement {
  const result = doc.createElement('button')
  result.type = 'button'
  result.textContent = label
  result.className = className
  result.addEventListener('click', run)
  return result
}

function textInput(doc: Document, value: string, label: string, save: (value: string) => void): HTMLInputElement {
  const input = doc.createElement('input')
  input.value = value
  input.setAttribute('aria-label', label)
  input.addEventListener('change', () => save(input.value))
  return input
}

function configPath<T extends HTMLElement>(element: T, path: string[]): T {
  element.dataset['configPath'] = JSON.stringify(path)
  return element
}

function renameVariable(definition: StateMachineDefinition, from: string, to: string): void {
  if (!to || to === from || to in definition.initial) return
  const nextInitial: Record<string, StateValue> = {}
  for (const [name, value] of Object.entries(definition.initial)) nextInitial[name === from ? to : name] = value
  definition.initial = nextInitial
  if (definition.lanes) definition.lanes = definition.lanes.map(name => name === from ? to : name)
  for (const transition of definition.transitions) {
    if (transition.when && from in transition.when) {
      transition.when[to] = transition.when[from]!
      delete transition.when[from]
    }
    if (from in transition.set) {
      transition.set[to] = transition.set[from]!
      delete transition.set[from]
    }
  }
}

/** Small, schema-shaped editor. It deliberately edits the one persisted
 * definition directly; there is no parallel form model or textual DSL. */
export function renderStateMachineAuthoring(el: HTMLElement, input: StateMachineAuthoringInput): void {
  const fingerprint = JSON.stringify([input.config, input.tiers.map(tier => [tier.id, tier.name])])
  if (el.dataset['fingerprint'] === fingerprint) return
  el.dataset['fingerprint'] = fingerprint
  el.replaceChildren()
  const doc = el.ownerDocument
  const config = input.config
  const save = (mutate: (next: StateMachinesConfig) => void): void => {
    const next = clone(config)
    mutate(next)
    input.onChange(next)
  }

  const toolbar = doc.createElement('div')
  toolbar.className = 'machines-author-toolbar'
  const description = doc.createElement('span')
  description.textContent = config && Object.keys(config.stateMachines).length > 0
    ? 'Definitions are collaborative document data.'
    : 'No StateMachines yet.'
  toolbar.append(description, button(doc, '+ Add StateMachine', () => save(next => {
    const id = uniqueName('machine', Object.keys(next.stateMachines))
    next.stateMachines[id] = { name: id, input: {}, initial: { state: '' }, transitions: [] }
  })))
  el.append(toolbar)

  for (const [machineId, definition] of Object.entries(config?.stateMachines ?? {})) {
    const machinePath = ['stateMachines', machineId]
    const section = doc.createElement('details')
    configPath(section, machinePath)
    section.className = 'machines-author-machine'
    section.open = true
    const summary = doc.createElement('summary')
    summary.textContent = definition.name || machineId
    section.append(summary)

    const identity = doc.createElement('div')
    identity.className = 'machines-author-row'
    const name = configPath(textInput(doc, definition.name, 'StateMachine name', value => save(next => { next.stateMachines[machineId]!.name = value })), [...machinePath, 'name'])
    identity.append('Name ', name, button(doc, 'Delete', () => {
      if (confirm(`Delete StateMachine “${definition.name || machineId}”?`)) save(next => { delete next.stateMachines[machineId] })
    }, 'danger'))
    section.append(identity)

    const inputs = doc.createElement('fieldset')
    configPath(inputs, [...machinePath, 'input'])
    const inputsLegend = doc.createElement('legend'); inputsLegend.textContent = 'Inputs'; inputs.append(inputsLegend)
    const predicates = configPath(textInput(doc, (definition.input.predicates ?? []).join(', '), 'Predicates', value => save(next => {
      next.stateMachines[machineId]!.input.predicates = value.split(',').map(item => item.trim()).filter(Boolean)
    })), [...machinePath, 'input', 'predicates'])
    const predicateRow = doc.createElement('label'); predicateRow.textContent = 'Predicates '; predicateRow.append(predicates)
    inputs.append(predicateRow)
    const tierList = doc.createElement('div'); tierList.className = 'machines-author-checks'
    for (const tier of input.tiers) {
      const label = doc.createElement('label')
      const checkbox = doc.createElement('input'); checkbox.type = 'checkbox'
      checkbox.checked = definition.input.tierIds?.includes(tier.id) ?? false
      checkbox.addEventListener('change', () => save(next => {
        const selected = new Set(next.stateMachines[machineId]!.input.tierIds ?? [])
        if (checkbox.checked) selected.add(tier.id); else selected.delete(tier.id)
        next.stateMachines[machineId]!.input.tierIds = [...selected]
      }))
      label.append(checkbox, ` ${tier.name}`); tierList.append(label)
    }
    inputs.append(tierList)
    section.append(inputs)

    const variables = doc.createElement('fieldset')
    const variablesLegend = doc.createElement('legend'); variablesLegend.textContent = 'Initial variables'; variables.append(variablesLegend)
    for (const [variable, value] of Object.entries(definition.initial)) {
      const row = doc.createElement('div'); row.className = 'machines-author-grid variables'
      row.append(
        textInput(doc, variable, 'Variable name', nextName => save(next => renameVariable(next.stateMachines[machineId]!, variable, nextName.trim()))),
        textInput(doc, String(value), `Initial value for ${variable}`, text => save(next => {
          next.stateMachines[machineId]!.initial[variable] = parseValue(text, value)
        })),
        button(doc, '×', () => save(next => {
          const machine = next.stateMachines[machineId]!
          delete machine.initial[variable]
          for (const transition of machine.transitions) {
            delete transition.when?.[variable]
            delete transition.set[variable]
          }
        })),
      )
      variables.append(row)
    }
    variables.append(button(doc, '+ Variable', () => save(next => {
      const machine = next.stateMachines[machineId]!
      machine.initial[uniqueName('variable', Object.keys(machine.initial))] = ''
    })))
    section.append(variables)

    const transitions = doc.createElement('fieldset')
    const transitionsLegend = doc.createElement('legend'); transitionsLegend.textContent = 'Transitions'; transitions.append(transitionsLegend)
    definition.transitions.forEach((transition, transitionIndex) => {
      const card = doc.createElement('details'); card.className = 'machines-author-transition'; card.open = true
      const transitionPath = [...machinePath, 'transitions', String(transitionIndex)]
      configPath(card, transitionPath)
      const heading = doc.createElement('summary'); heading.textContent = transition.on || 'new transition'; card.append(heading)
      const onRow = doc.createElement('div'); onRow.className = 'machines-author-row'
      onRow.append('On ', configPath(textInput(doc, transition.on, 'Event predicate', value => save(next => {
        next.stateMachines[machineId]!.transitions[transitionIndex]!.on = value
      })), [...transitionPath, 'on']), button(doc, 'Delete', () => save(next => { next.stateMachines[machineId]!.transitions.splice(transitionIndex, 1) }), 'danger'))
      card.append(onRow)

      const grid = doc.createElement('div'); grid.className = 'machines-author-transition-grid'
      for (const [variable, initial] of Object.entries(definition.initial)) {
        const guard = doc.createElement('input'); guard.type = 'checkbox'; guard.checked = variable in (transition.when ?? {})
        const guardValue = textInput(doc, String(transition.when?.[variable] ?? initial), `Guard value for ${variable}`, text => save(next => {
          const item = next.stateMachines[machineId]!.transitions[transitionIndex]!
          item.when = { ...(item.when ?? {}), [variable]: parseValue(text, initial) }
        }))
        configPath(guardValue, [...transitionPath, 'when', variable])
        guardValue.disabled = !guard.checked
        guard.addEventListener('change', () => save(next => {
          const item = next.stateMachines[machineId]!.transitions[transitionIndex]!
          if (guard.checked) item.when = { ...(item.when ?? {}), [variable]: initial }
          else { delete item.when?.[variable]; if (item.when && Object.keys(item.when).length === 0) delete item.when }
        }))

        const assignment = transition.set[variable]
        const enabled = doc.createElement('input'); enabled.type = 'checkbox'; enabled.checked = assignment !== undefined
        const mode = doc.createElement('select')
        mode.append(new Option('constant', 'constant'), new Option('event argument', 'event'))
        mode.value = typeof assignment === 'object' ? 'event' : 'constant'; mode.disabled = !enabled.checked
        const assignmentText = textInput(doc,
          typeof assignment === 'object' ? assignment.eventArg : String(assignment ?? initial),
          `Assignment for ${variable}`,
          text => save(next => {
            const target = next.stateMachines[machineId]!.transitions[transitionIndex]!.set
            target[variable] = mode.value === 'event' ? { eventArg: text } : parseValue(text, initial)
          }))
        configPath(assignmentText, [...transitionPath, 'set', variable])
        assignmentText.disabled = !enabled.checked
        enabled.addEventListener('change', () => save(next => {
          const target = next.stateMachines[machineId]!.transitions[transitionIndex]!.set
          if (enabled.checked) target[variable] = initial; else delete target[variable]
        }))
        mode.addEventListener('change', () => save(next => {
          next.stateMachines[machineId]!.transitions[transitionIndex]!.set[variable] =
            mode.value === 'event' ? { eventArg: assignmentText.value } : parseValue(assignmentText.value, initial)
        }))

        const label = doc.createElement('span'); label.textContent = variable
        grid.append(label, guard, guardValue, enabled, mode, assignmentText)
      }
      card.append(grid); transitions.append(card)
    })
    transitions.append(button(doc, '+ Transition', () => save(next => {
      next.stateMachines[machineId]!.transitions.push({ on: '', set: {} })
    })))
    section.append(transitions)
    el.append(section)
  }
}
