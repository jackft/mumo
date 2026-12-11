# @mumo/plugin-types

Type definitions for writing mumo plugins: autocomplete and type checking for
the three modules the app offers a plugin — `@mumo/plugin-api`, `@mumo/core`
and `@mumo/symbolic-parser`.

Those modules are not installable packages; the app supplies its own copies
when it loads your plugin. This package only describes them to your editor.

## Use

```sh
npm install --save-dev @mumo/plugin-types
```

Then, next to your plugin file, a `jsconfig.json` (or the same options in a
`tsconfig.json`):

```json
{
  "compilerOptions": {
    "checkJs": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "types": ["@mumo/plugin-types"]
  }
}
```

In a JavaScript plugin, say what the default export returns so `ctx` is typed:

```js
/** @returns {import('@mumo/plugin-api').MumoPlugin} */
export default function () {
  return { id: 'my-plugin', apiVersion: 3, activate(ctx) { /* … */ } }
}
```

Without npm, copy `index.d.ts` beside your plugin; it works the same way.

## Versions

The major version is the plugin API version (`PLUGIN_API_VERSION`) the types
describe. `@mumo/plugin-api` is the contract and only changes with it;
`@mumo/core` and `@mumo/symbolic-parser` are the app's internals and may change in
any release.

## Maintaining (in the mumo repo)

`index.d.ts` is generated from the workspace sources — never edit it. After
changing anything a plugin can import, run `pnpm gen:plugin-types` and commit
the result. `tests/sync.test.ts` fails if the file is stale, if it disagrees
with what the app hands plugins at runtime, or if the example plugins in
`plugins/examples` stop type-checking against it.
