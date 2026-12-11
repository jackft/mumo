import type { AnnotationStore } from './store.js'
import type { StoreReader } from './store-reader.js'

/**
 * Which plugins a document depends on, kept IN the document.
 *
 * A plugin's annotations are plain data, but what they mean — which belongs
 * to which, how they are labelled — is the plugin's code. Someone who opens
 * the document without that plugin (a collaborator, a script) sees untyped
 * bags of features and can leave them inconsistent without knowing. So the
 * document records, for each plugin that has written to it, the plugin's
 * version and the types it wrote; a reader can then say "this document uses
 * argmap 1.2.0, which is not loaded" instead of staying silent.
 *
 * Stored as ordinary plugin data under PLUGIN_USES_KEY, so it travels with
 * everything else: files, collaboration, undo, and Python.
 */
export const PLUGIN_USES_KEY = 'mumo:plugins'

export interface PluginUse {
  /** The version of the plugin that last wrote ('' when it declares none). */
  version: string
  /** The annotation, relation and entity types it has written. */
  types: string[]
}

/** The recorded uses, decoded defensively (documents are user data). */
export function pluginUses(store: StoreReader): Record<string, PluginUse> {
  const raw = store.getPluginData(PLUGIN_USES_KEY)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const uses: Record<string, PluginUse> = {}
  for (const [pluginId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue
    const { version, types } = value as { version?: unknown; types?: unknown }
    uses[pluginId] = {
      version: typeof version === 'string' ? version : '',
      types: Array.isArray(types) ? types.filter((type): type is string => typeof type === 'string') : [],
    }
  }
  return uses
}

/** 1.10.0 > 1.9.3. Versions that are not dotted numbers compare as equal. */
function compareVersions(a: string, b: string): number {
  const parts = (version: string) => version.split('.').map(Number)
  const left = parts(a), right = parts(b)
  if ([...left, ...right].some(Number.isNaN)) return 0
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/** Note that plugin `pluginId` (at `version`) wrote to the document, and
 *  optionally a type it wrote. Changes nothing when already recorded; the
 *  version only ever moves forward. */
export function recordPluginUse(store: AnnotationStore, pluginId: string, version: string, type?: string): void {
  const uses = pluginUses(store)
  const current = uses[pluginId]
  const newer = !current || compareVersions(version, current.version) > 0 || (current.version === '' && version !== '')
  const newType = type !== undefined && !current?.types.includes(type)
  if (current && !newer && !newType) return
  uses[pluginId] = {
    version: newer ? version : current.version,
    types: newType ? [...(current?.types ?? []), type].sort() : current?.types ?? [],
  }
  store.setPluginData(PLUGIN_USES_KEY, uses)
}

export interface UnmetPluginUses {
  /** Plugins the document has data from that are not loaded. */
  missing: Array<{ id: string; version: string }>
  /** Loaded, but older than the version that wrote the document. */
  outdated: Array<{ id: string; needs: string; has: string }>
}

/** Which of the document's plugin dependencies the running app does not
 *  meet. `loaded` maps each loaded plugin's id to its version. A recorded
 *  use only counts while the document still holds data from that plugin:
 *  something of one of its types (live or suggested), or its own blob. A
 *  blob with no record (a hand-made document) counts as a use of that
 *  plugin at an unknown version; keys under `mumo:` are the app's own. */
export function unmetPluginUses(store: StoreReader, loaded: Readonly<Record<string, string>>): UnmetPluginUses {
  const present = new Set<string>()
  for (const annotation of store.allAnnotations()) present.add(annotation.type)
  for (const relation of store.allRelations()) present.add(relation.type)
  for (const entity of store.allEntities()) present.add(entity.type)
  for (const { change } of store.allSuggestions()) {
    if (change.type === 'annotation:add' || change.type === 'textlet:add') present.add(change.annotation.type)
    else if (change.type === 'relation:add') present.add(change.relation.type)
    else if (change.type === 'entity:add') present.add(change.entity.type)
  }
  const unmet: UnmetPluginUses = { missing: [], outdated: [] }
  const uses = pluginUses(store)
  for (const id of Object.keys(store.allPluginData())) {
    if (!id.startsWith('mumo:')) uses[id] ??= { version: '', types: [] }
  }
  for (const [id, use] of Object.entries(uses).sort(([a], [b]) => a.localeCompare(b))) {
    const stillUsed = use.types.some(type => present.has(type)) || store.getPluginData(id) !== undefined
    if (!stillUsed) continue
    const has = loaded[id]
    if (has === undefined) unmet.missing.push({ id, version: use.version })
    else if (compareVersions(has, use.version) < 0) unmet.outdated.push({ id, needs: use.version, has })
  }
  return unmet
}

/** The sentence(s) to show a user for unmet dependencies; '' when all are met. */
export function describeUnmetPluginUses({ missing, outdated }: UnmetPluginUses): string {
  const named = (id: string, version: string) => version ? `${id} ${version}` : id
  const lines: string[] = []
  if (missing.length > 0) {
    lines.push(`This document uses ${missing.length === 1 ? 'a plugin that is' : 'plugins that are'} not loaded: ${missing.map(m => named(m.id, m.version)).join(', ')}.`
      + ' Its data is kept and shown as plain annotations, but nothing keeps it consistent: deleting something may leave what belonged to it behind.')
  }
  if (outdated.length > 0) {
    lines.push(`This document was written with a newer version of ${outdated.map(o => `${o.id} (${o.needs}; you have ${o.has || 'an unversioned one'})`).join(', ')}.`
      + ' Update the plugin before editing its data.')
  }
  return lines.join('\n\n')
}
