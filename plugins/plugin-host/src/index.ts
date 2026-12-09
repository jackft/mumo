// @mumo/plugin-host — the app-side plugin SYSTEM: the reference PluginHost
// (lifecycle, config scoping, crash containment, surface aggregation), the
// runtime user-plugin loader (load a user-authored MumoPlugin from a file
// with no recompile), and the adapter mapping plugin StateLanes onto the
// app's timeline. Sits above @mumo/plugin-api (the host↔plugin contract) and
// @mumo/symbolic-parser; consumed only by the app. Plugins themselves (e.g. @mumo/plugin-state-machines) depend on the
// CONTRACT, never on this host.

export { PluginHost, matchesHotkey, writeApiFor } from './host.js'
export type { HostedToolPanel, PluginHostOptions, TranscriptHost } from './host.js'

export {
  UserPluginManager, pluginModules, installPluginModules, validateUserPlugin,
  importFromSource, pluginUrlForPath,
} from './userPlugins.js'
export type {
  UserPluginEntry, UserPluginStatus,
  PluginHostLike, UserPluginManagerOpts,
} from './userPlugins.js'

export { pluginLanesToTimeline } from './toTimeline.js'
export { exportNamesOf, failingModuleSource, moduleShimSource, PLUGIN_MODULES_GLOBAL, rewritePluginImports } from './pluginModules.js'
