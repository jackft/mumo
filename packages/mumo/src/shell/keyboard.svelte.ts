// The keyboard: what a key press does, in order.
//
// Undo and redo first, then the app's commands (see appCommands.svelte.ts), then
// Escape — which dismisses exactly one thing, the topmost — then plugins'
// hotkeys, the edit/annotate mode keys, and the keys that only mean
// something outside text: filling a pattern's slots, deleting the selected
// annotation, starting a pattern by its hotkey.

import { eventKey, normalizeKeyEvent } from './keybindings.js'
import type { ActionId } from './keybindings.js'
import { matchesHotkey } from '@mumo/plugin-host'
import type * as Y from 'yjs'
import type { CommandRegistry } from './commands.js'
import type { Session } from '../session.svelte.js'
import type { Controllers } from '../controllers.js'

export interface KeyboardDeps {
  readonly undoManager: Y.UndoManager
  readonly commands: CommandRegistry
}

export function createKeyboard(session: Session, controllers: Controllers, app: KeyboardDeps) {
  function matchKey(e: KeyboardEvent, id: ActionId): boolean {
    const combo = normalizeKeyEvent(e)
    return !!combo && combo === session.view.keyBindings[id]
  }
  let _annotateTypeCount = 0
  function _jiggleModeSwitch() {
    _annotateTypeCount++
    if (_annotateTypeCount >= 5) {
      if (session.view.modeJiggle) { session.view.modeJiggle = false; requestAnimationFrame(() => { session.view.modeJiggle = true }) }
      else session.view.modeJiggle = true
      if (session.view.modeFlash) { session.view.modeFlash = false; requestAnimationFrame(() => { session.view.modeFlash = true }) }
      else session.view.modeFlash = true
      _annotateTypeCount = 0
    }
  }

  function closeDialogs() {
    controllers.tierEditing.closeTierDialogs()
    if (controllers.interchange.eafImportDlg.open)     controllers.interchange.eafImportDlg     = { ...controllers.interchange.eafImportDlg,     open: false }
    session.view.patternSchemaDlgOpen     = false
    session.view.vocabDlgOpen           = false
    session.view.lingTypeDlgOpen        = false
    session.view.symbolDlgOpen          = false
    session.view.preferencesDlgOpen     = false
    controllers.videoTracks.mappingDialogTrackSet = null
    controllers.videoTracks.vizDialogOpen       = false
    session.view.timelineGearMenuOpen         = false
    session.view.timelineGearMenuPos          = null
  }

  const anyDialogOpen = () =>
    controllers.tierEditing.anyTierDialogOpen() || controllers.interchange.eafImportDlg.open ||
    session.view.patternSchemaDlgOpen || session.view.vocabDlgOpen || session.view.lingTypeDlgOpen || session.view.symbolDlgOpen || session.view.preferencesDlgOpen ||
    controllers.videoTracks.mappingDialogTrackSet !== null || controllers.videoTracks.vizDialogOpen || session.view.timelineGearMenuOpen
  function handleKeydown(e: KeyboardEvent) {
    const _target      = e.target as HTMLElement
    const inPMEditor   = !!_target.closest?.('.ProseMirror')
    const inNativeInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(_target.tagName)

    // Undo/redo — not rebindable; always route to PM unless already inside PM or native input.
    // e.key is 'Z' when Shift is held, so compare lowercased or Ctrl+Shift+Z never matches.
    const _undoKey = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && (_undoKey === 'z' || _undoKey === 'y') && !e.altKey) {
      if (!inNativeInput && !inPMEditor) {
        e.preventDefault()
        if (_undoKey === 'z' && !e.shiftKey) {
          app.undoManager.undo()
        } else {
          app.undoManager.redo()
        }
      }
    }
    if (app.commands.handleKey(e, 'global', session.view.keyBindings) === 'exclusive') return
    if (e.key === 'Escape') {
      // Layered Esc: one keypress dismisses exactly ONE thing, topmost first —
      // something that already handled this Esc (e.g. the transcript editor's
      // own exit-edit-mode keymap), then menus, then open dialogs/context
      // menus, then an armed fill mode. Never fall through.
      if (e.defaultPrevented) return
      if (session.view.openMenu) { session.view.openMenu = null; return }
      if (session.view.editorCtxMenu.open || controllers.tierEditing.ctxMenu.open || controllers.barMenu.menu.open || anyDialogOpen()) {
        const focused = document.activeElement as HTMLElement | null
        if (focused && (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA')) {
          focused.blur()
          return
        }
        session.view.closeEditorCtxMenu()
        controllers.tierEditing.closeCtxMenu()
        controllers.barMenu.close()
        closeDialogs()
        return
      }
      if (session.slotFillMode) { controllers.patternTools.handleCancelSlotFill(); return }
      if (session.pluginPick) { session.pluginHost.cancelPick(); return }
      if (session.view.editorMode === 'edit' && (e.target as HTMLElement).isContentEditable) {
        session.setEditorMode('annotate')
      }
    }
    app.commands.handleKey(e, 'global-late', session.view.keyBindings)
    // Plugin commands (e.g. event stamping) — after built-ins so those win.
    if (!inNativeInput) {
      for (const cmd of controllers.plugins.commands) {
        if (cmd.hotkey && cmd.enabled?.() !== false && matchesHotkey({ key: eventKey(e), ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey }, cmd.hotkey)) { e.preventDefault(); cmd.run(); break }
      }
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && eventKey(e) === 's' && !inNativeInput) {
      e.preventDefault(); controllers.patternTools.createSequenceFromSelection()
    }
    const inText = _target.isContentEditable || inNativeInput
    if (matchKey(e, 'mode_edit') && session.view.editorMode === 'annotate' && (!inText || inPMEditor)) {
      e.preventDefault(); session.setEditorMode('edit')
    }
    if (matchKey(e, 'mode_annotate') && session.view.editorMode === 'edit' && (!inText || inPMEditor)) {
      e.preventDefault(); session.setEditorMode('annotate')
    }
    if (session.view.editorMode === 'annotate' && inPMEditor && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      _jiggleModeSwitch()
    }
    if (!inText) {
      if (session.view.editorMode === 'annotate' && controllers.patternTools.selectedPatternId && !e.ctrlKey && !e.altKey && !e.metaKey
               && e.key >= '1' && e.key <= '9') {
        const slotIdx = parseInt(e.key) - 1
        const pattern = session.patterns.find(f => f.id === controllers.patternTools.selectedPatternId)
        const schema = pattern ? session.patternSchemas.find(s => s.id === pattern.schemaId) : null
        const slotSchema = schema?.slots[slotIdx]
        if (slotSchema) {
          e.preventDefault()
          controllers.patternTools.handleRequestSlotFill(controllers.patternTools.selectedPatternId, slotSchema.id, slotSchema.anchorKind, slotSchema.tierId)
        }
      }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && session.selectedId) {
        if (session.store.getAnnotation(session.selectedId)) {
          e.preventDefault()
          controllers.timelineEditing.deleteAnnotation(session.selectedId)
          session.selectedId = null
          session.timeline?.setSelectedId(null)
        }
      }
      else if (app.commands.handleKey(e, 'outside-text', session.view.keyBindings, { firstOnly: true })) { /* a transport key */ }
      else {
        const combo = normalizeKeyEvent(e)
        if (combo) {
          const match = session.store.allPatternSchemas().find(s => s.hotkey === combo)
          if (match) { e.preventDefault(); controllers.patternTools.selectedPatternId = session.store.addPattern(match.id).id; controllers.patternTools.updateSlotRefStyles(controllers.patternTools.selectedPatternId); controllers.patternTools.broadcastFrameId(controllers.patternTools.selectedPatternId) }
        }
      }
    }
  }

  return {
    handleKeydown,
  }
}
