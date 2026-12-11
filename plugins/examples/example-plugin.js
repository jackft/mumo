// Example mumo user plugin — a working template.
//
// A plugin is ONE ES module file whose default export is the plugin:
// `{ id, apiVersion, activate(ctx) }`. It can import the modules the app
// offers — and nothing else; anything more has to be bundled into the file:
//   - '@mumo/plugin-api'  the plugin contract (and its version number)
//   - '@mumo/core'        the document model: anchors, ids, constants
//   - '@mumo/symbolic-parser'    the term calculus: parse and evaluate terms
// For autocomplete and type checking in your editor, install the types:
// `npm install --save-dev @mumo/plugin-types` and list it under `types` in
// a jsconfig.json (see that package's README). The JSDoc comments below are
// what tie this file to them.
// Those imports give you the app's OWN copies, so there is one of everything.
// Everything about the open document arrives through `ctx`, passed to
// activate(): store access, change notifications, playhead time, scoped
// config, writes that respect Track changes, and the UI surfaces (lanes,
// panels, badges, diagnostics, commands).
//
// Three ways to load it:
//   1. Machine level — View ▸ Plugins… ▸ Add plugin… (persists across
//      sessions; Reload re-imports after you edit the file).
//   2. Environment level (desktop) — list it in a `mumo.plugins.json` next
//      to your .mumo documents (see example alongside this file); you'll be
//      asked once whether to trust that folder.
//   3. A document never loads a plugin by itself. It does REMEMBER the
//      plugins that wrote to it — id, version (the `version` field below)
//      and the types they wrote — so someone who opens it without this
//      plugin, or with an older one, is told so instead of seeing
//      unexplained data. Documents can never cause code to load.
//
// Plugins run with full access to the app — load only code you trust.

import { PLUGIN_API_VERSION, playheadToolPanel } from '@mumo/plugin-api'
import { buildEvalEnv, evalTerm } from '@mumo/symbolic-parser'
import { FEATURE_TERM, isTerm } from '@mumo/core'

/** @returns {import('@mumo/plugin-api').MumoPlugin} */
export default function () {
  return {
    id: 'example-word-count',
    // The contract version this file was written for. A literal number is
    // the usual choice; the app refuses a plugin written for another one.
    apiVersion: PLUGIN_API_VERSION,
    name: 'Example: word count',
    // Your plugin's own version. Documents it writes to remember it.
    version: '0.0.1',

    activate(ctx) {
      let lanes = []
      let utteranceCount = 0

      // ── UI surfaces: register ONCE; presence can be declarative (`when`).
      ctx.ui.registerLaneProvider(() => lanes)
      // A tab of its own in the tool panel. playheadToolPanel is the short
      // form for a tab that just redraws as the playhead moves; write
      // `mount(el)` yourself for anything richer.
      ctx.ui.registerToolPanel(playheadToolPanel(ctx, {
        id: 'example-word-count-panel',
        title: 'Word count',
        // Shown only while there's something to show — no manual
        // register/unregister bookkeeping needed.
        when: () => utteranceCount > 0,
        render(el, atSeconds) {
          el.replaceChildren()
          const p = el.ownerDocument.createElement('p')
          p.textContent = `${utteranceCount} time-anchored annotation(s); playhead at ${atSeconds.toFixed(1)}s`
          el.append(p)
        },
      }))
      // A command can sit in one of the app's menus (`menu`: 'file', 'edit',
      // 'selection', 'view', 'tier', 'type'), after the app's own entries.
      // Without `menu` it is reachable by its hotkey only. Two optional
      // functions say how it shows there: `enabled()` (greyed while false)
      // and `checked()` (a tick, for something that switches on and off).
      ctx.commands.register({
        id: 'example-word-count:log',
        title: 'Log word-count lanes to console',
        menu: 'view',
        enabled: () => lanes.length > 0,
        run: () => console.log('[example-word-count]', lanes),
      })

      // ── The one pattern every plugin should follow: compute everything
      // from the document ONCE at activation (so a plugin loaded after the
      // document is already open sees current state immediately), then
      // recompute on every change. onStoreChange covers config changes too —
      // one subscription is all you need. Derived state is never persisted:
      // recomputing from the document is what keeps collaborators agreeing.
      const recompute = () => {
        // Scoped config: this plugin's own slot in the document's pluginData.
        // A document carrying this config implicitly declares it needs this
        // plugin (users without it see a "plugin missing" warning).
        const config = ctx.config.get() ?? {}
        const minSeconds = typeof config.minSeconds === 'number' ? config.minSeconds : 0

        // Events, resolved from plain annotations — the app's convention
        // (reference implementation: plugins/plugin-state-machines/src/index.ts's
        // collectEvents): an event's name is `features.predicate ?? ann.type`,
        // its time comes from the annotation's time anchor.
        const events = []
        for (const ann of ctx.store.allAnnotations()) {
          const t = ann.anchors.find((a) => a.type === 'time')
          if (!t || t.start < minSeconds) continue
          events.push({ name: ann.features.predicate ?? ann.type, t: t.start, end: t.end })
        }
        utteranceCount = events.length

        // A cumulative-count step-function lane for the timeline.
        events.sort((a, b) => a.t - b.t)
        lanes = [{
          id: 'example:count',
          label: 'annotations so far',
          segments: events.map((e, i) => ({
            start: e.t,
            end: events[i + 1]?.t ?? e.t + 5,
            label: String(i + 1),
          })),
        }]

        // Term evaluation, when you need it: a stored TermJSON (e.g. an
        // interpretation's FEATURE_TERM) evaluates against the document's
        // entity environment.
        const env = buildEvalEnv(ctx.store)
        /** @type {import('@mumo/plugin-api').Diagnostic[]} */
        const diags = []
        for (const ann of ctx.store.allAnnotations()) {
          const term = ann.features[FEATURE_TERM]
          if (!isTerm(term)) continue
          try {
            evalTerm(term, env)
          } catch (e) {
            diags.push({ severity: 'info', message: `term on ${ann.id} does not evaluate standalone: ${e.message}`, annId: ann.id })
          }
        }
        ctx.diagnostics.set(diags)
      }

      recompute()
      ctx.onStoreChange(recompute)
      // Optional cleanup (timers, workers, module-level state) — surfaces
      // registered via ctx.ui/commands are auto-unregistered for you.
      return () => {}
    },
  }
}
