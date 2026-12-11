<script lang="ts">
  // The menubar. It draws the menus it is given (menus.ts) and runs their
  // commands (commands.ts); it knows nothing about what any of them do.
  import type { CommandRegistry } from './commands.js'
  import { formatCombo } from './keybindings.js'
  import { HELP_MENU_ID, type Menu, type MenuEntry, type MenuItem } from './menus.js'
  import type { CollabMode, CollabStatus } from '../collab/collab.js'

  let {
    menus,
    commands,
    openMenu = $bindable(null),
    appIconUrl,
    inspectorWidth,
    onShowCollections,
    collab,
  }: {
    menus: Menu[]
    commands: CommandRegistry
    /** The id of the open menu, or null. Bound: the app closes it on Escape
     *  and opens Help from the native menu. */
    openMenu?: string | null
    appIconUrl: string
    /** Width of the tool panel beside the transcript (0 when hidden). */
    inspectorWidth: number
    /** Present on desktop: go to the collections view. */
    onShowCollections?: (() => void) | undefined
    /** A live (or connecting) collaboration session, or null. */
    collab: {
      status: CollabStatus
      mode: CollabMode | null
      roomId: string | null
      onInvite(): void
      onStop(): void
    } | null
  } = $props()

  function toggleMenu(id: string) { openMenu = openMenu === id ? null : id }
  function menuHover(id: string) { if (openMenu !== null) openMenu = id }

  function labelOf(item: MenuItem): string {
    if (item.label !== undefined) return item.label
    const command = item.command ? commands.get(item.command) : undefined
    return command ? (command.label?.() ?? command.title) : ''
  }

  /** Whether the row shows a tick box, and whether it is ticked. */
  function tickOf(item: MenuItem): boolean | null {
    if (item.tickedWhenAll) return item.tickedWhenAll.every(id => commands.get(id)?.checked?.() === true)
    const checked = item.command ? commands.get(item.command)?.checked : undefined
    return checked ? checked() : null
  }

  function disabledOf(item: MenuItem): boolean {
    return item.command ? commands.get(item.command)?.enabled?.() === false : false
  }

  function click(item: MenuItem) {
    if (!item.command) {
      if (item.closeOnClick) openMenu = null
      return
    }
    if (!item.keepOpen) openMenu = null
    commands.run(item.command)
  }
</script>

{#snippet row(item: MenuItem)}
  {@const tick = tickOf(item)}
  <button onclick={() => click(item)} disabled={disabledOf(item)}>
    {#if tick !== null}
      <span class="mb-check" class:mb-checked={tick}></span>
    {:else if item.tickSpace}
      <span class="mb-check mb-check-ghost"></span>
    {/if}
    {labelOf(item)}
    {#if item.submenu}<span class="mb-arrow">▶</span>{/if}
    {#if item.kbd}<span class="mb-kbd">{item.kbd}</span>{/if}
  </button>
{/snippet}

{#snippet rows(entries: MenuEntry[])}
  {#each entries as entry, i (i)}
    {#if entry.type === 'separator'}
      <hr class="mb-sep" />
    {:else if entry.type === 'label'}
      <span class="mb-label">{entry.text}</span>
    {:else if entry.submenu}
      <div class="mb-sub-wrap">
        {@render row(entry)}
        <div class="mb-sub-drop">
          {@render rows(entry.submenu)}
        </div>
      </div>
    {:else}
      {@render row(entry)}
    {/if}
  {/each}
{/snippet}

<header class="menubar" style="--inspector-w:{inspectorWidth}px">
  <img src={appIconUrl} class="mb-app-icon" alt="mumo" aria-hidden="true" />
  {#each menus as menu (menu.id)}
    <div class="mb-wrap">
      <button class="mb-btn" class:mb-open={openMenu === menu.id}
        onclick={() => toggleMenu(menu.id)} onmouseenter={() => menuHover(menu.id)}
      >{menu.title}</button>
      {#if openMenu === menu.id}
        {#if menu.id === HELP_MENU_ID}
          <div class="mb-drop mb-drop-right mb-drop-help">
            <span class="mb-help-section">Playback</span>
            <div class="mb-help-row"><kbd>Space</kbd><span>Play / pause</span></div>
            <div class="mb-help-row"><kbd>Ctrl+Space</kbd><span>Play / pause (works while editing)</span></div>
            <div class="mb-help-row"><kbd>Ctrl+Shift+Space</kbd><span>Loop current utterance / stop loop play</span></div>
            <div class="mb-help-row"><kbd>{formatCombo('alt+arrowright')}</kbd><span>Next utterance</span></div>
            <div class="mb-help-row"><kbd>{formatCombo('alt+arrowleft')}</kbd><span>Restart current utterance (tap twice for previous)</span></div>
            <div class="mb-help-row"><kbd>L</kbd><span>Play</span></div>
            <div class="mb-help-row"><kbd>K</kbd><span>Pause</span></div>
            <div class="mb-help-row"><kbd>J</kbd><span>Pause &amp; skip back 2s</span></div>
            <div class="mb-help-row"><kbd>←</kbd> <kbd>→</kbd><span>±1 pattern (1/30s)</span></div>
            <div class="mb-help-row"><kbd>Shift+←</kbd> <kbd>Shift+→</kbd><span>±1 second</span></div>
            <div class="mb-help-row"><kbd>Home</kbd><span>Go to start</span></div>
            <div class="mb-help-row"><kbd>End</kbd><span>Go to end</span></div>
            <div class="mb-help-row"><kbd>\</kbd><span>Arm / disarm loop on selection or bar</span></div>
            <div class="mb-help-row"><kbd>Ctrl+\</kbd><span>Stop looping play (pause + disarm)</span></div>
            <div class="mb-help-row"><kbd>Ctrl+=</kbd> <kbd>Ctrl++</kbd><span>Speed up</span></div>
            <div class="mb-help-row"><kbd>Ctrl+-</kbd><span>Slow down</span></div>
            <div class="mb-help-row"><kbd>Ctrl+Shift+↓</kbd> <kbd>Ctrl+Shift+↑</kbd><span>Solo next / prev audio track</span></div>
            <div class="mb-help-row"><kbd>Ctrl+Shift+U</kbd><span>Unmute all audio tracks</span></div>
            <div class="mb-help-row"><kbd>S</kbd><span>Cycle snap mode (all / vad / waveform / spectrogram / off)</span></div>
            <hr class="mb-sep" />
            <span class="mb-help-section">Editing</span>
            <div class="mb-help-row"><kbd>Esc</kbd><span>Enter ANNOTATE mode (pattern hotkeys active)</span></div>
            <div class="mb-help-row"><kbd>e</kbd><span>Return to EDIT mode</span></div>
            <hr class="mb-sep" />
            <span class="mb-help-section">Patterns</span>
            <div class="mb-help-row"><span class="mb-help-note">Assign per-schema hotkeys in Type → Pattern schemas</span></div>
            <hr class="mb-sep" />
            <span class="mb-help-section">Note</span>
            <div class="mb-help-row"><span class="mb-help-note">Playback hotkeys inactive when transcript editor is focused</span></div>
          </div>
        {:else}
          <div class="mb-drop">
            {@render rows(menu.entries)}
          </div>
        {/if}
      {/if}
    </div>
  {/each}

  <div class="mb-spacer"></div>
  {#if onShowCollections}
    <button class="mb-collection-btn" onclick={() => { openMenu = null; onShowCollections() }}>
      Collections →
    </button>
  {/if}

  {#if collab}
    <div class="mb-wrap mb-collab" class:mb-collab-live={collab.status === 'connected'}>
      <span class="mb-collab-dot" class:mb-collab-dot-on={collab.status === 'connected'}></span>
      <span class="mb-collab-label">
        {collab.mode === 'webrtc' ? 'P2P' : 'Server'} · {collab.status === 'connected' ? 'Live' : collab.status}
      </span>
      {#if collab.roomId}
        <button class="mb-collab-invite" onclick={collab.onInvite}>
          Invite
        </button>
      {/if}
      <button class="mb-collab-stop icon-btn" onclick={collab.onStop} title="Stop collaboration">✕</button>
    </div>
  {/if}
</header>

<style>
  .menubar {
    display: flex;
    align-items: center;
    gap: 0;
    /* Keep clear of the window's own buttons, wherever the desktop app
       says they are: on the left on macOS (the traffic lights), on the
       right on Windows and Linux. */
    padding: 0 max(0.5rem, calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)))
      0 max(0.5rem, env(titlebar-area-x, var(--window-controls-left, 0px)));
    background: var(--color-menubar-bg);
    border-bottom: 1px solid var(--color-bg-5);
    flex-shrink: 0;
    height: 40px;
    -webkit-app-region: drag;
  }

  .mb-app-icon {
    height: 20px;
    width: 20px;
    margin-right: 4px;
    flex-shrink: 0;
    image-rendering: auto;
    -webkit-app-region: no-drag;
  }


  .mb-spacer {
    flex: 1;
    -webkit-app-region: drag;
  }

  .mb-collection-btn {
    -webkit-app-region: no-drag;
    background: none;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-xs);
    padding: 2px 10px;
    font-size: var(--font-sm);
    cursor: pointer;
    color: var(--color-text-1);
    white-space: nowrap;
    margin-right: 6px;
  }
  .mb-collection-btn:hover {
    background: var(--color-bg-1);
    border-color: var(--color-text-muted);
  }

  .mb-wrap {
    position: relative;
    z-index: 300;
  }

  .mb-btn {
    padding: 2px 8px;
    border: none;
    border-radius: var(--radius-xs);
    background: none;
    cursor: pointer;
    font-size: var(--font-sm);
    color: var(--color-text-1);
    height: 22px;
    -webkit-app-region: no-drag;
  }
  .mb-btn:hover, .mb-btn.mb-open { background: var(--color-bg-4); }
  .mb-btn:disabled { color: var(--color-text-placeholder); cursor: default; }
  .mb-btn:disabled:hover { background: none; }

  .mb-collab {
    margin-left: 0.5rem;
    display: flex; align-items: center; gap: 0.35rem;
    padding: 0 0.3rem 0 0.6rem;
    height: 22px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--color-border);
    background: var(--color-bg-2);
    -webkit-app-region: no-drag;
  }
  .mb-collab.mb-collab-live {
    background: var(--color-active-light);
    border-color: var(--color-active-border);
  }
  .mb-collab-dot {
    width: 7px; height: 7px; border-radius: 50%;
    background: var(--color-text-faint);
    flex-shrink: 0;
    transition: background 0.3s;
  }
  .mb-collab-dot.mb-collab-dot-on {
    background: var(--color-active);
    box-shadow: 0 0 0 2px var(--color-active-light);
  }
  .mb-collab-label {
    font-size: var(--font-xs);
    color: var(--color-text-3);
    white-space: nowrap;
  }
  .mb-collab-live .mb-collab-label { color: var(--color-active-dark); }
  .mb-collab-invite {
    font-size: var(--font-xs);
    padding: 0.15rem 0.55rem;
    border: none;
    border-radius: var(--radius-sm);
    background: var(--color-primary);
    color: var(--color-on-accent);
    cursor: pointer;
    font-weight: 600;
    line-height: 1.4;
    white-space: nowrap;
  }
  .mb-collab-invite:hover { background: var(--color-primary-hover); }
  .mb-collab-stop {
    width: 18px; height: 18px;
    padding: 0;
    font-size: var(--font-2xs);
    border-radius: 50%;
    border: none;
    background: none;
    color: var(--color-text-muted);
    cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    flex-shrink: 0;
  }
  .mb-collab-stop:hover { background: var(--color-danger-light); color: var(--color-danger); }


  .mb-drop {
    position: absolute;
    top: 100%;
    left: 0;
    z-index: 300;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border-strong);
    box-shadow: var(--shadow-menu);
    min-width: 190px;
    padding: 4px 0;
    display: flex;
    flex-direction: column;
  }

  .mb-drop button {
    border: none;
    border-radius: 0;
    background: none;
    padding: 5px 12px 5px 26px;
    text-align: left;
    font-size: var(--font-sm);
    display: flex;
    align-items: center;
    justify-content: flex-start;
    width: 100%;
    color: var(--color-text-1);
  }
  .mb-drop button:hover { background: var(--color-bg-menu-hover); }
  .mb-drop button:disabled { color: var(--color-text-placeholder); cursor: default; }
  .mb-drop button:disabled:hover { background: none; }

  .mb-sep { border: none; border-top: 1px solid var(--color-divider); margin: 3px 0; }

  .mb-sub-wrap { position: relative; }
  .mb-sub-drop {
    display: none;
    position: absolute; left: 100%; top: -5px;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border-strong);
    box-shadow: var(--shadow-menu);
    min-width: 160px;
    padding: 4px 0;
    flex-direction: column;
    z-index: 301;
  }
  .mb-sub-wrap:hover > .mb-sub-drop { display: flex; }
  .mb-arrow { font-size: 9px; color: var(--color-text-muted); margin-left: auto; padding-left: 12px; }

  .mb-drop-right { left: auto; right: 0; }
  .mb-drop-help { min-width: 280px; padding: 6px 0; }
  .mb-help-section {
    display: block;
    padding: 4px 12px 2px;
    font-size: var(--font-2xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-text-light);
  }
  .mb-help-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    padding: 2px 12px;
    font-size: var(--font-sm);
    color: var(--color-text-1);
  }
  .mb-help-row kbd {
    display: inline-block;
    font-family: monospace;
    font-size: var(--font-xs);
    background: var(--color-bg-1);
    border: 1px solid var(--color-bg-5);
    border-radius: var(--radius-xs);
    padding: 0 4px;
    line-height: 1.5;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .mb-help-row span { color: var(--color-text-2); }
  .mb-help-note { font-size: var(--font-xs); color: var(--color-text-muted); font-style: italic; }
  .mb-label { font-size: var(--font-xs); color: var(--color-text-muted); padding: 0.15rem 0.6rem 0; display: block; }
</style>
