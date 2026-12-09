// The Logic plugin's panels (Svelte). Kept apart from the package's main
// entry so the view model can be imported without a Svelte compiler.
export { default as LogicPanel } from './LogicPanel.svelte'
export { default as EntitiesPanel } from './EntitiesPanel.svelte'
export { logicPlugin, LOGIC_PLUGIN_ID } from './plugin.svelte.js'
export type { LogicPluginOptions } from './plugin.svelte.js'
