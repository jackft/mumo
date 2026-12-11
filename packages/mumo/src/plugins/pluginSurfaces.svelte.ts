// What plugins add to the app's surface, kept current.
//
// Plugins contribute lanes on the timeline, tabs in the tool panel, display
// panels beside the artifacts, entries in the transcript's selection menu,
// and commands. The plugin host says when any of that changed; this turns
// the host's answer into state the app renders, and keeps the plugins'
// commands registered among the app's own.

import { redrawAllRepresentations } from '@mumo/editor'
import type { AppCommand, CommandRegistry } from '../shell/commands.js'
import { pluginCommandId } from '../shell/menus.js'
import type { Session } from '../session.svelte.js'

export interface PluginSurfacesDeps {
  /** Rebuild the timeline's lanes and bars now. */
  readonly pushTimelineData: () => void
  /** Where the app's commands are registered; plugins' commands join them. */
  readonly registry: CommandRegistry
}

export function createPluginSurfaces(session: Session, app: PluginSurfacesDeps) {
  const { pluginHost } = session
  let _pluginLanesTimer: ReturnType<typeof setTimeout> | null = null
  // Display panels (a plugin's view of a task artifact) render in the media
  // pane's Artifacts tab — they reconstruct a task artifact's state, so
  // they live beside the artifact documents. The app redraws them
  // through render(el, atSeconds) as the playhead moves.
  let displayPanels = $state(pluginHost.displayPanels())
  const artifactDisplayMounts = new Map<string, HTMLElement>()
  $effect(() => {
    const t = session.playhead
    for (const panel of displayPanels) {
      const el = artifactDisplayMounts.get(panel.id)
      if (el) panel.render(el, t)
    }
  })
  function mountArtifactDisplay(el: HTMLElement, panelId: string) {
    artifactDisplayMounts.set(panelId, el)
    const panel = displayPanels.find(p => p.id === panelId)
    if (panel) panel.render(el, session.playhead)
    return { destroy() { artifactDisplayMounts.delete(panelId) } }
  }
  pluginHost.onSurfacesChanged(() => {
    if (_pluginLanesTimer !== null) clearTimeout(_pluginLanesTimer)
    _pluginLanesTimer = setTimeout(() => { _pluginLanesTimer = null; app.pushTimelineData() }, 0)
    displayPanels = pluginHost.displayPanels()
    toolPanels = pluginHost.toolPanels()
    selectionMenuItems = pluginHost.selectionMenuItems()
    session.pluginPick = pluginHost.armedPick()
    _syncPluginCommands()
    // One "point at something" mode at a time: a plugin's pick replaces an
    // armed pattern slot.
    if (session.pluginPick) session.slotFillMode = null
    redrawAllRepresentations()
  })
  /** Plugin tabs in the tool panel, and a plugin's request to open one. */
  let toolPanels = $state.raw(pluginHost.toolPanels())
  let toolPanelRequest = $state<{ key: string; n: number } | null>(null)
  pluginHost.onShowToolPanel((key) => { toolPanelRequest = { key, n: (toolPanelRequest?.n ?? 0) + 1 } })
  /** Entries plugins add to the transcript's selection menu. */
  let selectionMenuItems = $state.raw(pluginHost.selectionMenuItems())
  /** Plugins' commands, kept among the app's so that menus can list them. */
  let commands = $state.raw(pluginHost.commands())
  let _unregisterPluginCommands: (() => void) | null = null
  function _syncPluginCommands() {
    _unregisterPluginCommands?.()
    commands = pluginHost.commands()
    // Two plugins may pick the same command id; the first keeps it.
    const seen = new Set<string>()
    const unique = commands.filter(command => !seen.has(command.id) && !!seen.add(command.id))
    _unregisterPluginCommands = app.registry.registerAll(unique.map((command): AppCommand => ({
      id: pluginCommandId(command.id),
      title: command.title,
      run: () => { command.run() },
      ...(command.enabled ? { enabled: () => command.enabled?.() ?? true } : {}),
      ...(command.checked ? { checked: () => command.checked?.() ?? false } : {}),
    })))
  }

  return {
    get displayPanels() { return displayPanels },
    /** The panels shown as tiles beside the videos. */
    get mediaDisplayPanels() { return displayPanels.filter(panel => panel.placement === 'media') },
    mountArtifactDisplay,
    get toolPanels() { return toolPanels },
    get toolPanelRequest() { return toolPanelRequest },
    get selectionMenuItems() { return selectionMenuItems },
    get commands() { return commands },
  }
}
