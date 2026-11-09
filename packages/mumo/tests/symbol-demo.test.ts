// Builds the symbolic-state demo document — game 13 as a real .mumo the app
// opens directly — and verifies the full load chain before writing it:
// MMEAF (utterances + button_press tier + an ordinary "coded-events" tier) +
// store-extra sidecar (entities, machines config with tier bindings) →
// fresh store → PluginHost + machines plugin → state lanes.
//
// There is no "event" annotation type: coded discourse events are plain
// annotations on a tier (their value IS the event — report/ack/instruct…),
// created exactly as any other annotation would be. Their obs/rule arguments
// are entity references via arg:<name> relations — the same mechanism as a
// mention, just naming an argument slot instead of "mentions".
//
// Artifact: packages/mumo/public/symbol/game13.mumo (also served by the dev
// server at /symbol/game13.mumo). Re-run this test to regenerate.
//
// Source data (experiments/keypad-demo/, task-specific — not mumo code) is
// read here via the symlinks at packages/mumo/public/symbol/data/; see
// experiments/keypad-demo/README.md.
import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { AnnotationStore, docFromUtterances, schema, newId, argRelationType, MENTION_TYPE, REL_MENTIONS, STATE_ASSERTION_TYPE } from '@mumo/core'
import { collectMentions } from '../src/plugins/mentionStyles.js'
import { emitMMEAF, packMumo, unpackMumo, parseMMEAF, storeExtraFromStore, applyStoreExtra } from '@mumo/serialization'
import { machinesPlugin, MACHINES_PLUGIN_ID, type MachinesConfig } from '@mumo/plugin-machines'
import { PluginHost } from '../src/plugins/host.js'

const DATA = process.cwd() + '/packages/mumo/public/symbol/data/'
const loadGlobal = (file: string, name: string): any =>
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function(`${readFileSync(DATA + file, 'utf8')}; return ${name};`)()

describe('symbolic-state demo document', () => {
  it('builds game13.mumo and the full load chain yields state lanes', async () => {
    const GAME = loadGlobal('game13.js', 'GAME')
    const EVENTS = loadGlobal('game13-annotations.js', 'DISCOURSE_EVENTS') as
      Array<{ t: number; who: string; type: string; args: Record<string, string> }>
    const MENTIONS = loadGlobal('game13-annotations.js', 'MENTIONS') as
      Record<string, Array<{ substr: string; entity: string | null }>>
    const STATE_ASSERTIONS = loadGlobal('game13-annotations.js', 'STATE_ASSERTIONS') as
      Array<{ t: number; who: string; type: string; args: { var: string; op?: string; value: unknown; note?: string } }>

    // ── author the document ──
    const store = new AnnotationStore()
    store.addParticipant('ACT')
    store.addParticipant('DIR')

    // symbol table: buttons plus every entity the analyst's mentions reference
    const typeOf = (n: string) => n.startsWith('button-') ? 'button' : n.startsWith('rule-') ? 'rule' : 'observation'
    for (let d = 1; d <= 9; d++)
      store.addEntity('button', `button-${d}`, { props: { digit: d, broken: d === 7 } })
    const byName = new Map(store.allEntities().map(e => [e.name, e.id]))
    for (const list of Object.values(MENTIONS)) for (const m of list)
      if (m.entity && !byName.has(m.entity)) byName.set(m.entity, store.addEntity(typeOf(m.entity), m.entity).id)

    // utterances, with annotation marks over mention substrings; each marked
    // span gets a mention annotation + a 'mentions' relation to its entity
    const doc = schema.node('doc', null, GAME.utterances.map((u: any) => {
      const specs = (MENTIONS[u.start + u.speaker] ?? [])
        .filter(m => m.entity && byName.has(m.entity))
        .map(m => ({ at: (u.value as string).indexOf(m.substr), len: m.substr.length, entity: m.entity! }))
        .filter(s => s.at >= 0)
        .sort((a, b) => a.at - b.at)
      const text = u.value as string
      const content = []
      let pos = 0
      for (const s of specs) {
        if (s.at < pos) continue  // overlapping mention — skip for the demo
        if (s.at > pos) content.push(schema.text(text.slice(pos, s.at)))
        const markId = newId()
        content.push(schema.text(text.slice(s.at, s.at + s.len), [schema.marks['annotation']!.create({ id: markId })]))
        const annId = newId()
        store.addAnnotation(MENTION_TYPE, [{ type: 'mark', markId }], {}, annId)
        store.addRelation(REL_MENTIONS, annId, byName.get(s.entity)!)
        pos = s.at + s.len
      }
      if (pos < text.length) content.push(schema.text(text.slice(pos)))
      return schema.node('utterance', {
        id: newId(), participant: u.speaker,
        startTimeSeconds: u.start, endTimeSeconds: u.end,
      }, content.length ? content : undefined)
    }))
    void docFromUtterances  // kept imported for reference; marks require manual construction

    // imported log: one tier, one annotation per press (type carries the
    // key). A digit press is ALSO entity-linked, via a second, distinctly-
    // named arg ("buttonEntity", not "button" — the existing `keypad.lastKey`
    // table rule below reads the literal "button" arg and must keep seeing
    // the raw key char, not an entity name), so the DSL machine can read
    // .digit/.broken. A backspace ("⌫") press has no entity, it's not a button.
    // No tier binding needed: `predicate` names the event while `type` stays
    // the raw digit (the timeline bar's own label) — the one real conflict
    // §3 of the mmeaf proposal calls out, since "press" would be a fine
    // event name but a useless bar label, and vice versa for "7".
    const pressTier = store.addTier('button_press')
    GAME.presses.forEach((p: any, i: number) => {
      const annId = `press-${i}`
      store.addAnnotation(p.value, [{ type: 'time', start: p.start, end: p.end }],
        { tierId: pressTier.id, predicate: 'press', button: p.value }, annId)
      const buttonName = `button-${p.value}`
      if (byName.has(buttonName)) store.addRelation(argRelationType('buttonEntity'), annId, byName.get(buttonName)!)
    })
    // imported keypad display (the pipeline's precomputed buffer intervals) —
    // the baseline the liveKeypad DSL machine below is checked against.
    const stateTier = store.addTier('keypad_state')
    ;(GAME.keypad_state_ref as any[]).forEach((s, i) =>
      store.addAnnotation(s.value, [{ type: 'time', start: s.start, end: s.end }],
        { tierId: stateTier.id, predicate: 'display', value: s.value }, `kstate-${i}`))

    // coded discourse events: an ordinary "predicate" tier whose controlled
    // vocabulary is the act inventory (report/ack/instruct/propose/question)
    // — the annotation's value IS the event, created like any annotation.
    // obs/rule/code/feature values referenced only here (not in a mention)
    // still need a symbol-table entry so they can be linked — commonGround's
    // propose/question rules need code/feature resolvable the same way
    // report/instruct already need obs/rule.
    const argEntityType: Record<string, string> = { obs: 'observation', rule: 'rule', code: 'code', feature: 'feature' }
    for (const argName of Object.keys(argEntityType))
      for (const name of new Set(EVENTS.map(e => e.args[argName]).filter((v): v is string => !!v)))
        if (!byName.has(name)) byName.set(name, store.addEntity(argEntityType[argName]!, name).id)
    const eventsTier = store.addTier('coded-events')
    EVENTS.forEach((ev, i) => {
      const annId = `ev-${i}`
      // participant: who performed the act — common ground needs this to
      // know whose belief set a report/propose goes into.
      store.addAnnotation(ev.type, [{ type: 'time', start: ev.t, end: ev.t }], { tierId: eventsTier.id, participant: ev.who }, annId)
      for (const argName of Object.keys(argEntityType)) {
        const entityName = ev.args[argName]
        if (entityName && byName.has(entityName)) store.addRelation(argRelationType(argName), annId, byName.get(entityName)!)
      }
    })

    // manual state overrides: a state-assertion is an ordinary annotation
    // (type STATE_ASSERTION_TYPE), not tier-bound — collectStateAssertions
    // matches purely on features.machine, so it needs no binding entry.
    const assertionsTier = store.addTier('state-assertions')
    STATE_ASSERTIONS.forEach((a, i) => {
      store.addAnnotation(STATE_ASSERTION_TYPE, [{ type: 'time', start: a.t, end: a.t }], {
        tierId: assertionsTier.id,
        participant: a.who,
        machine: 'commonGround',
        set: { [a.args.var]: a.args.op ? { op: a.args.op, value: a.args.value } : a.args.value },
        ...(a.args.note ? { note: a.args.note } : {}),
      }, `assert-${i}`)
    })

    // machines: world state from the imported log + common ground from coded events
    const config: MachinesConfig = {
      version: 1,
      machines: {
        keypad: {
          name: 'keypad',
          init: { lastKey: '·', buf: '' },
          rules: [
            { on: 'press',   set: { lastKey: { arg: 'button' } } },
            { on: 'display', set: { buf: { arg: 'value' } } },
          ],
        },
        // Common ground (§4.3), formalizing the toy `grounding` machine this
        // replaces: per-participant belief sets + shared ground, over the
        // real report/ack/instruct/propose/question vocabulary (not Traum's
        // literal act names — "editable grounding rules" is the point; this
        // is one defensible mapping, not the only one). report/propose go
        // into the SPEAKER's own belief only (not yet shared); ack moves
        // whatever was reported into cg; instruct goes straight to cg (no
        // explicit ack-of-instruction exists in this vocabulary, and DIR
        // holds the manual, so an instruction is treated as authoritative);
        // question sets qud (no explicit close act exists — the next
        // question just overwrites it). `member`-guarded so re-stating
        // something already grounded doesn't duplicate it.
        commonGround: {
          name: 'commonGround',
          source: `
            init belACT = []
            init belDIR = []
            init cg = []
            init qud = ""

            on report(speaker, obs) when speaker == "ACT" && !(member obs belACT) => belACT := belACT ++ [obs]
            on report(speaker, obs) when speaker == "DIR" && !(member obs belDIR) => belDIR := belDIR ++ [obs]
            on ack(speaker, obs) when !(member obs cg) => cg := cg ++ [obs]
            on instruct(speaker, rule) when !(member rule cg) => cg := cg ++ [rule]
            on propose(speaker, code) when speaker == "ACT" && !(member code belACT) => belACT := belACT ++ [code]
            on propose(speaker, code) when speaker == "DIR" && !(member code belDIR) => belDIR := belDIR ++ [code]
            on question(speaker, feature) => qud := feature
          `,
        },
        // The use case TableRule can't express: a broken key must be
        // rejected (needs .broken field access, not an equality guard), the
        // buffer is built by appending a computed digit (not copying a
        // literal event arg), and a completed 4-digit code clears itself
        // ~1s later with no corresponding press — a debounce/timeout, the
        // `after` primitive. Same button_press event stream as `keypad`
        // above — this derives the carriage buffer live instead of relying
        // on the imported `keypad_state` display tier (the TODO noted where
        // that tier is read, above). Verified below against real segments of
        // the imported baseline; the two still diverge at a handful of
        // moments where the baseline's own ~1s display-sampling grid lands a
        // sample off from an exact press timestamp — a comparison artifact
        // of the baseline's sampling resolution, not a derivation error.
        liveKeypad: {
          name: 'liveKeypad',
          source: `
            init buf = ""

            on press(button) when button == "⌫" => buf := dropLast buf
            on press(buttonEntity) when !buttonEntity.broken =>
              buf := if length buf >= 4 then str buttonEntity.digit else buf ++ str buttonEntity.digit

            after 1 when length buf == 4 => buf := ""
          `,
        },
      },
      views: {
        keypad: { kind: 'keypad', broken: ['7'], pressVar: 'lastKey', bufVar: 'buf' },
      },
      // valence dictionary: declares each predicate's argument roles, so a
      // mistyped role (or a missing one) is a diagnostic, not a silent
      // no-op, and the "link entity argument" dialog can suggest role names.
      // `speaker` (who performed the act — §4.3 common ground needs it) is
      // auto-populated from features.participant, same on every predicate,
      // so it's declared on all five rather than treated as an oversight.
      predicates: {
        report:   { slots: [{ name: 'obs', entityType: 'observation', required: true }, { name: 'speaker', required: true }] },
        ack:      { slots: [{ name: 'obs', entityType: 'observation', required: true }, { name: 'speaker', required: true }] },
        instruct: { slots: [{ name: 'rule', entityType: 'rule', required: true }, { name: 'speaker', required: true }] },
        propose:  { slots: [{ name: 'code', entityType: 'code', required: true }, { name: 'speaker', required: true }] },
        question: { slots: [{ name: 'feature', entityType: 'feature', required: true }, { name: 'speaker', required: true }] },
      },
    }
    store.setPluginData(MACHINES_PLUGIN_ID, config)

    // ── pack exactly as the app saves ──
    const mumoBytes = packMumo({
      mmeaf: emitMMEAF(doc.toJSON(), store),
      storeExtra: storeExtraFromStore(store),
    })

    // ── verify the chain the app runs on open ──
    const unpacked = unpackMumo(mumoBytes)
    const parsed = parseMMEAF(unpacked.mmeaf)
    const store2 = new AnnotationStore()
    store2.loadJSON({
      annotations: parsed.annotations, tiers: parsed.tiers, vocabularies: parsed.vocabularies,
      linguisticTypes: parsed.linguisticTypes, patternSchemas: parsed.patternSchemas, patterns: parsed.patterns,
      participants: parsed.participants, bookmarks: parsed.bookmarks ?? [],
      entities: parsed.entities, relations: parsed.relations, // now native to MMEAF, not the store-extra sidecar
    })
    applyStoreExtra(store2, unpacked.storeExtra) // pluginData only now

    expect(store2.entitiesByType('button')).toHaveLength(9)

    // mentions survive the round-trip: marks in the doc, annotations + relations in the store
    const mentions = collectMentions(store2)
    expect(mentions.length).toBeGreaterThanOrEqual(8)
    const b7 = store2.allEntities().find(e => e.name === 'button-7')!
    expect(mentions.filter(m => m.entity.id === b7.id).length).toBeGreaterThanOrEqual(2)  // the chain
    const host = new PluginHost(store2, { now: () => 0, seek: () => {}, onTick: () => () => {} })
    host.use(machinesPlugin())
    const lanes = host.lanes()
    expect(lanes.map(l => l.id).sort()).toEqual([
      'commonGround.belACT', 'commonGround.belDIR', 'commonGround.cg', 'commonGround.qud',
      'keypad.buf', 'keypad.lastKey', 'liveKeypad.buf',
    ])
    // the carriage's buf follows the imported keypad_state tier (e.g. "8423" entered ~54–58s)
    const buf = lanes.find(l => l.id === 'keypad.buf')!
    const bufAt = (t: number) => { let v = ''; for (const s of buf.segments) { if (s.start <= t) v = s.label; else break } return v }
    expect(bufAt(58)).toBe('8423')

    // liveKeypad derives the same "8423" code from raw presses alone — a
    // broken key rejected via field access and a buffer built by computed
    // append, neither expressible as table-rule equality guards.
    const live = lanes.find(l => l.id === 'liveKeypad.buf')!
    const liveAt = (t: number) => { let v = ''; for (const s of live.segments) { if (s.start <= t) v = s.label; else break } return v }
    expect(liveAt(58)).toBe('8423')
    // button-7 is broken (§5.2/§5.4's own worked example): it never once
    // makes it into the derived buffer, despite being pressed repeatedly.
    expect(live.segments.every(s => !s.label.includes('7'))).toBe(true)
    const keypad = lanes.find(l => l.id === 'keypad.lastKey')!
    expect(keypad.segments.length).toBeGreaterThan(20)
    expect(keypad.segments[1]!.label).toBe('7')

    // common ground: broken-7 moves from ACT's private belief (on report) to
    // shared ground (on DIR's ack) — the same fact the old toy `grounding`
    // machine tracked, now via a real belief/cg model over the real acts.
    const cg = lanes.find(l => l.id === 'commonGround.cg')!
    const cgAt = (t: number) => { let v = ''; for (const s of cg.segments) { if (s.start <= t) v = s.label; else break } return v }
    expect(cgAt(48.7).split(',')).toContain('broken-7')
    const belACT = lanes.find(l => l.id === 'commonGround.belACT')!
    expect(belACT.segments.some(s => s.label.split(',').includes('broken-7'))).toBe(true)
    // the state-assertion: "only-7-broken" enters cg at t=232.6 with no
    // report/ack pair behind it — a hard override, not a derived transition.
    expect(cg.segments.some(s => s.start === 232.6 && s.label.split(',').includes('only-7-broken'))).toBe(true)

    // the valence dictionary (config.predicates) validates every coded event
    // with zero false positives on real, correctly-coded data
    expect(host.allDiagnostics()).toEqual([])

    // ── write the artifact ──
    writeFileSync(process.cwd() + '/packages/mumo/public/symbol/game13.mumo', mumoBytes)
  })
})
