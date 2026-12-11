// The menubar, as data: which commands appear in which menu, in what order.
// What a command does, whether it is ticked and whether it is available all
// come from the command itself (commands.ts) — a menu only places it.

/** One row of a menu. */
export type MenuEntry =
  | { type: 'separator' }
  | { type: 'label'; text: string }
  | MenuItem

export interface MenuItem {
  type?: 'item'
  /** The command this row runs; its title, tick and availability are the
   *  row's. A row without one is only a submenu's heading. */
  command?: string
  /** Shown instead of the command's own title. */
  label?: string
  /** The shortcut printed at the right (display only — keys are handled by
   *  the command's binding, not here). */
  kbd?: string
  /** A row with no command that still closes the menu when clicked. */
  closeOnClick?: boolean
  /** The menu stays open after the click: for a toggle you may want to
   *  flip more than one of. */
  keepOpen?: boolean
  /** Keep the tick column's space without drawing a box, so the label
   *  lines up with ticked rows above and below. */
  tickSpace?: boolean
  /** For a submenu heading: tick it when every one of these commands is on. */
  tickedWhenAll?: string[]
  submenu?: MenuEntry[]
}

export interface Menu {
  id: string
  title: string
  entries: MenuEntry[]
}

const SEPARATOR: MenuEntry = { type: 'separator' }

export interface MenuFlags {
  /** The embedding page lets the user open files. */
  fileOpen: boolean
  /** Collaboration is available at all. */
  collab: boolean
  /** A development build (shows the Debug menu). */
  dev: boolean
  mac: boolean
}

/** The id of the Help menu, whose content is the shortcut reference
 *  (drawn by the menubar itself), not a list of commands. */
export const HELP_MENU_ID = 'help'

export function appMenus(flags: MenuFlags): Menu[] {
  const file: MenuEntry[] = [
    { command: 'file:newWindow' },
    ...(flags.fileOpen ? [{
      command: 'file:open',
      submenu: [
        { command: 'file:openMumo' },
        { command: 'file:openMMEAF' },
        { command: 'file:openEAF' },
        { command: 'file:openJSON' },
      ],
    }] : []),
    { command: 'media:loadMedia', label: 'Link media…' },
    { command: 'file:addArtifact' },
    { command: 'file:save' },
    {
      command: 'file:saveAs',
      submenu: [
        { command: 'file:saveAs', label: 'Save .mumo As…' },
        { command: 'file:saveMMEAF' },
        {
          command: 'file:saveEAF',
          submenu: [
            { command: 'file:saveEAFWithTokens' },
            { command: 'file:saveEAF', label: 'Without token tiers' },
          ],
        },
        { command: 'file:saveJSON' },
      ],
    },
    {
      label: 'Export',
      closeOnClick: true,
      submenu: [
        { command: 'file:exportVTT' },
        { command: 'file:exportTXT' },
        { command: 'file:exportCSV' },
        { command: 'file:exportBoxesCSV' },
      ],
    },
    ...(flags.fileOpen ? [SEPARATOR, { command: 'file:openTemplate' }] : []),
    {
      command: 'file:saveTemplate',
      submenu: [
        { command: 'file:saveETF' },
        { command: 'file:saveMMETF' },
      ],
    },
    { command: 'file:applyTemplate' },
    SEPARATOR,
    { command: 'file:setLanguage' },
    SEPARATOR,
    ...(flags.fileOpen ? [{
      label: 'Import video detections',
      submenu: [
        { command: 'tracks:importCOCO', label: 'COCO JSON…' },
        { command: 'tracks:importMOT', label: 'MOT CSV…' },
      ],
    }, SEPARATOR] : []),
    { command: 'plugins:manage' },
    ...(flags.collab ? [SEPARATOR, { command: 'collaborate:start', label: 'Collaborate…' }] : []),
  ]

  const edit: MenuEntry[] = [
    { command: 'edit:undo', kbd: flags.mac ? '⌘Z' : 'Ctrl+Z' },
    { command: 'edit:redo', kbd: flags.mac ? '⌘⇧Z' : 'Ctrl+Y' },
    SEPARATOR,
    { command: 'edit:insertVisualization', kbd: flags.mac ? '⌥⇧↵' : 'Alt+Shift+↵' },
    { command: 'edit:insertComment', kbd: flags.mac ? '⌥/' : 'Alt+/' },
    SEPARATOR,
    { command: 'edit:participants' },
    { command: 'edit:tiers' },
    SEPARATOR,
    { command: 'edit:preferences' },
    SEPARATOR,
    { command: 'edit:toggleSuggest', keepOpen: true },
  ]

  const selection: MenuEntry[] = [
    { command: 'selection:createTextlet', label: 'Create Textlet', kbd: flags.mac ? '⌥A' : 'Alt+A' },
    { command: 'selection:linkEntity', kbd: flags.mac ? '⌥E' : 'Alt+E' },
  ]

  const guides = ['view:guideLeft', 'view:guideSeparator', 'view:guideRight']
  const view: MenuEntry[] = [
    { command: 'view:toggleTranscript', keepOpen: true },
    { command: 'view:toggleInspector', keepOpen: true },
    { command: 'view:toggleGlosses', keepOpen: true },
    { command: 'view:toggleMentions', keepOpen: true },
    { command: 'view:toggleTextlets', keepOpen: true },
    { command: 'view:toggleUttTiers', keepOpen: true },
    {
      label: 'Guides',
      tickedWhenAll: guides,
      submenu: [
        { command: 'view:guidesAll', keepOpen: true },
        SEPARATOR,
        ...guides.map(command => ({ command, keepOpen: true })),
      ],
    },
    {
      label: 'Timestamps',
      tickSpace: true,
      submenu: [
        { command: 'view:showStartTime', keepOpen: true },
        { command: 'view:showEndTime', keepOpen: true },
        SEPARATOR,
        { type: 'label', text: 'Decimals' },
        ...[0, 1, 2, 3].map(n => ({ command: `view:timeDecimals:${n}`, keepOpen: true })),
      ],
    },
    SEPARATOR,
    {
      label: 'Video',
      tickSpace: true,
      submenu: [{ command: 'view:toggleVideoInfo' }, { command: 'video:toggleBoxDraw' }],
    },
    SEPARATOR,
    { command: 'view:trackViz', tickSpace: true },
  ]

  const tier: MenuEntry[] = [
    { command: 'tier:newTier' },
    SEPARATOR,
    { command: 'tier:segment' },
  ]

  const type: MenuEntry[] = [
    { command: 'type:lingTypes' },
    { command: 'type:vocabs' },
    { command: 'type:entities' },
    SEPARATOR,
    { command: 'type:patternSchemas' },
    SEPARATOR,
    { command: 'type:symbols' },
  ]

  const debug: MenuEntry[] = [
    { command: 'debug:showFps' },
    { command: 'debug:decodeTiming' },
    { command: 'debug:debugTray' },
  ]

  return [
    { id: 'file', title: 'File', entries: file },
    { id: 'edit', title: 'Edit', entries: edit },
    { id: 'selection', title: 'Selection', entries: selection },
    { id: 'view', title: 'View', entries: view },
    { id: 'tier', title: 'Tier', entries: tier },
    { id: 'type', title: 'Type', entries: type },
    ...(flags.dev ? [{ id: 'debug', title: 'Debug', entries: debug }] : []),
    { id: HELP_MENU_ID, title: 'Help', entries: [] },
  ]
}

/** The id a plugin's command goes by among the app's commands: its own
 *  id, set apart so that it can never take the place of one of the app's. */
export function pluginCommandId(id: string): string {
  return `plugin:${id}`
}

/** The menus with plugins' commands added: each goes at the end of the menu
 *  it names, below a separator. A command naming no menu, or a menu that is
 *  not shown, is not listed. */
export function withPluginCommands(menus: Menu[], pluginCommands: ReadonlyArray<{ id: string; menu?: string; checked?: unknown }>): Menu[] {
  return menus.map(menu => {
    if (menu.id === HELP_MENU_ID) return menu
    const added = pluginCommands.filter(command => command.menu === menu.id)
    if (added.length === 0) return menu
    return { ...menu, entries: [...menu.entries, SEPARATOR, ...added.map(command => ({ command: pluginCommandId(command.id), ...(command.checked ? { keepOpen: true } : {}) }))] }
  })
}
