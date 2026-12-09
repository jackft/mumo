// How a runtime-loaded plugin's `import … from '@mumo/…'` reaches the app's
// own copy of that module.
//
// A plugin file is loaded as-is — there is no bundler between the file and
// the browser — so a bare specifier like '@mumo/core' cannot resolve. Before
// the file is imported its text is rewritten: each import of a module the
// app offers is pointed at a tiny generated "shim" module, which re-exports
// the app's live module object from a well-known global. The plugin and the
// app therefore share ONE instance of every module (one AnnotationStore
// class, one set of constants), which a plugin bundling its own copy would
// not.
//
// This file has no imports on purpose: the desktop main process uses it too
// (it serves plugin files, so it does the rewriting there).

/** Where the app publishes the modules plugins may import, by specifier. */
export const PLUGIN_MODULES_GLOBAL = '__mumoPluginModules'

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** The names a shim can re-export from a module object. */
export function exportNamesOf(moduleObject: object): string[] {
  return Object.keys(moduleObject).filter(name => name !== 'default' && IDENTIFIER.test(name)).sort()
}

/** Source of the shim module for one offered specifier. */
export function moduleShimSource(specifier: string, exportNames: readonly string[]): string {
  const lines = [
    `const m = globalThis[${JSON.stringify(PLUGIN_MODULES_GLOBAL)}]?.[${JSON.stringify(specifier)}]`,
    `if (!m) throw new Error(${JSON.stringify(`mumo: module '${specifier}' is not available to plugins here`)})`,
    ...exportNames.filter(name => IDENTIFIER.test(name)).map(name => `export const ${name} = m.${name}`),
    'export default m',
  ]
  return `${lines.join('\n')}\n`
}

// `from '…'`, a side-effect `import '…'`, and a dynamic `import('…')`.
const SPECIFIER = /(\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\2/g

/** Rewrite a plugin's import specifiers. `urlFor` gives the shim URL for a
 *  specifier the app offers, or null. Throws — with a message meant for the
 *  Plugins dialog — on anything a single plugin file cannot import. */
export function rewritePluginImports(source: string, urlFor: (specifier: string) => string | null, offered: readonly string[]): string {
  return source.replace(SPECIFIER, (whole, lead: string, quote: string, specifier: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(specifier)) return whole   // already a URL
    if (specifier.startsWith('.') || specifier.startsWith('/')) {
      throw new Error(`cannot import '${specifier}': a plugin is one file — bundle it (keeping ${offered.join(', ')} external)`)
    }
    const url = urlFor(specifier)
    if (url === null) {
      throw new Error(`cannot import '${specifier}': plugins can import ${offered.join(', ')} — bundle anything else into the plugin file`)
    }
    return `${lead}${quote}${url}${quote}`
  })
}

/** A module that fails with this message when imported — how a loader
 *  reports a problem through `import()` itself. */
export function failingModuleSource(message: string): string {
  return `throw new Error(${JSON.stringify(message)})\n`
}
