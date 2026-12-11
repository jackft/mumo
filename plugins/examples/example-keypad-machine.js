// Example: a StateMachine defined in CODE (the game 13 keypad).
//
// The machine computes: this keypad's display and the codes entered follow
// from the keys pressed, so the analyst records presses only — nobody
// hand-codes "the display now reads 9534".
//
// The machine is also the event vocabulary. Each transition names an action
// (`on`) and the values it carries (`args`); the State panel turns every
// action into a "record at playhead" input, and the event dialog offers the
// same values. Variables show as timeline lanes and in the State panel.
//
// Load it like any plugin (View ▸ Plugins… ▸ Add plugin…). It needs no imports.
//
// Machines are registered with the built-in StateMachines plugin, through
// the service it offers other plugins: `context.services.use(name, fn)`
// calls `fn` with the service as soon as it is available, and whatever `fn`
// returns (here, the machine's unregister function) is called when this
// plugin is disabled or reloaded.

/** @returns {import('@mumo/plugin-api').MumoPlugin} */
export default function () {
  const CODE_LENGTH = 4
  const BROKEN_KEYS = ['7']

  return {
    id: 'example-keypad-machine',
    apiVersion: 3,
    name: 'Example: keypad machine',

    activate(context) {
      context.services.use('state-machines', machines => machines.register('keypad', {
        name: 'Keypad',
        initial: { lastKey: '·', buf: '', entered: '', attempts: 0 },
        transitions: [
          {
            on: 'press',
            args: { button: 'string' },
            apply(state, args) {
              const key = String(args.button)
              // A broken key registers as a press and changes nothing else.
              if (BROKEN_KEYS.includes(key)) return { lastKey: key }
              // A complete code stays on the display until the next key.
              const buf = state.buf.length === CODE_LENGTH ? '' : state.buf
              if (key === '⌫') return { lastKey: key, buf: buf.slice(0, -1) }
              const next = buf + key
              return next.length === CODE_LENGTH
                ? { lastKey: key, buf: next, entered: next, attempts: state.attempts + 1 }
                : { lastKey: key, buf: next }
            },
          },
        ],
        // Optional: draw it as the keypad device beside the video.
        view: { kind: 'keypad', broken: BROKEN_KEYS, pressVar: 'lastKey', bufVar: 'buf' },
      }))
    },
  }
}
