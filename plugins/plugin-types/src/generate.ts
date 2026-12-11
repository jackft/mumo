// Generates index.d.ts — the type definitions a plugin author's editor reads.
//
// A plugin imports '@mumo/plugin-api', '@mumo/core' and '@mumo/symbolic-parser', and
// the app hands it its own copies at load time (plugin-host's
// pluginModules()). None of the three is an installable package, so the
// types are published as ONE file of ambient `declare module` blocks, built
// here straight from the workspace sources. Nothing in index.d.ts is written
// by hand: tests/sync.test.ts regenerates it and fails when the committed
// file is stale, so changing the plugin surface and forgetting
// `pnpm gen:plugin-types` cannot reach main.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateDtsBundle } from 'dts-bundle-generator'

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(PACKAGE_DIR, '..', '..')

export const OUTPUT_PATH = join(PACKAGE_DIR, 'index.d.ts')

/** Each module a plugin may import, and the source file that defines it.
 *  Must list exactly what pluginModules() offers (sync.test.ts checks). */
export const MODULE_ENTRIES: Record<string, string> = {
  '@mumo/core': 'packages/core/src/index.ts',
  '@mumo/symbolic-parser': 'packages/symbolic-parser/src/index.ts',
  '@mumo/plugin-api': 'plugins/plugin-api/src/index.ts',
}

const CORE = '@mumo/core'

function bundle(entry: string, tsconfig: string): string {
  const [text] = generateDtsBundle(
    [{ filePath: join(REPO, entry), output: { noBanner: true, sortNodes: true } }],
    { preferredConfigPath: tsconfig },
  )
  return text!
}

/** Wrap one module's flat declarations in an ambient module block. Inside
 *  one, everything is already ambient, so `declare` is dropped. */
function ambientModule(specifier: string, declarations: string): string {
  const body = declarations
    .replace(/\r\n/g, '\n')
    .replace(/^export \{\};?\n/m, '')
    .replace(/^(export )?declare /gm, '$1')
    .trimEnd()
    .split('\n')
    .map(line => (line === '' ? '' : `  ${line}`))
    .join('\n')
  return `declare module '${specifier}' {\n${body}\n}\n`
}

const HEADER = `// GENERATED FILE — do not edit. Regenerate with \`pnpm gen:plugin-types\`.
//
// Types for the modules mumo offers to plugins. They are ambient: once this
// file is part of your project (see the package README), imports of
// '@mumo/plugin-api', '@mumo/core' and '@mumo/symbolic-parser' are typed.
//
// What is safe to rely on is '@mumo/plugin-api', versioned by
// PLUGIN_API_VERSION. '@mumo/core' and '@mumo/symbolic-parser' are the app's
// internals and can change between releases.
`

/** The full text of index.d.ts, built from the current sources. */
export function generatePluginTypes(): string {
  // The other two modules import core. To keep ONE declaration of each core
  // type (a class declared twice is two incompatible types), core is bundled
  // first and then shown to the bundler as an installed package, which makes
  // it leave `import … from '@mumo/core'` in place instead of inlining.
  const work = join(PACKAGE_DIR, 'node_modules', '.plugin-types')
  rmSync(work, { recursive: true, force: true })
  try {
    const coreText = bundle(MODULE_ENTRIES[CORE]!, join(REPO, 'packages/core/tsconfig.json'))
    const corePackage = join(work, 'node_modules', CORE)
    mkdirSync(corePackage, { recursive: true })
    writeFileSync(join(corePackage, 'index.d.ts'), coreText)
    writeFileSync(join(corePackage, 'package.json'), JSON.stringify({ name: CORE, types: 'index.d.ts' }))
    const tsconfig = join(work, 'tsconfig.json')
    writeFileSync(tsconfig, JSON.stringify({
      extends: join(REPO, 'tsconfig.base.json'),
      compilerOptions: { paths: { [CORE]: [join(corePackage, 'index.d.ts')] } },
      files: Object.values(MODULE_ENTRIES).filter(entry => entry !== MODULE_ENTRIES[CORE]).map(entry => join(REPO, entry)),
    }))

    const blocks = Object.entries(MODULE_ENTRIES).map(([specifier, entry]) =>
      ambientModule(specifier, specifier === CORE ? coreText : bundle(entry, tsconfig)))
    return `${HEADER}\n${blocks.join('\n')}`
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
