// @vitest-environment node
// Keeps the published plugin types honest. index.d.ts is generated, and
// these tests are what stop it drifting from the app: from the sources it is
// built from, from the modules the app really hands to plugins, from the
// contract version, and from the example plugins authors start with.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, it, expect } from 'vitest'
import { PLUGIN_API_VERSION } from '@mumo/plugin-api'
import { pluginModules } from '@mumo/plugin-host'
import { exportNamesOf } from '@mumo/plugin-host/modules'
import { generatePluginTypes, MODULE_ENTRIES, OUTPUT_PATH } from '../src/generate.js'

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const EXAMPLES = join(PACKAGE_DIR, '..', '..', 'docs', 'plugins')

/** A plugin author's project: the types file plus their plugin files, with
 *  no access to this workspace's own packages. */
function authorProgram(pluginFiles: string[] = []): ts.Program {
  return ts.createProgram([OUTPUT_PATH, ...pluginFiles], {
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowJs: true,
    checkJs: true,
    noEmit: true,
    strict: false,
    types: [],
  })
}

function diagnosticsOf(program: ts.Program): string[] {
  return ts.getPreEmitDiagnostics(program).map(d => {
    const where = d.file ? `${d.file.fileName}:${d.file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1} ` : ''
    return where + ts.flattenDiagnosticMessageText(d.messageText, '\n')
  })
}

describe('plugin types', () => {
  it('are up to date with the sources (run `pnpm gen:plugin-types` if this fails)', () => {
    const committed = readFileSync(OUTPUT_PATH, 'utf8')
    expect(generatePluginTypes() === committed, 'plugins/plugin-types/index.d.ts is stale — run `pnpm gen:plugin-types`').toBe(true)
  }, 120_000)

  it('cover exactly the modules the app offers to plugins', () => {
    expect(Object.keys(MODULE_ENTRIES).sort()).toEqual(Object.keys(pluginModules()).sort())
  })

  it('declare every value a plugin can import at runtime, and nothing that is not there', () => {
    const program = authorProgram()
    const checker = program.getTypeChecker()
    const ambient = new Map(checker.getAmbientModules().map(m => [m.name.replace(/['"]/g, ''), m]))
    for (const [specifier, moduleObject] of Object.entries(pluginModules())) {
      const declared = checker.getExportsOfModule(ambient.get(specifier)!)
        .filter(symbol => {
          const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
          return (target.flags & ts.SymbolFlags.Value) !== 0
        })
        .map(symbol => symbol.name)
        .sort()
      expect(declared, specifier).toEqual(exportNamesOf(moduleObject))
    }
  })

  it('are valid declarations, and the example plugins type-check against them', () => {
    expect(diagnosticsOf(authorProgram([
      join(EXAMPLES, 'example-plugin.js'),
      join(EXAMPLES, 'example-keypad-machine.js'),
    ]))).toEqual([])
  })

  it('carry the plugin API version as the package major version', () => {
    const { version } = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as { version: string }
    expect(Number(version.split('.')[0])).toBe(PLUGIN_API_VERSION)
  })
})
