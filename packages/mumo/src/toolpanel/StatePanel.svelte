<script lang="ts">
  // Renders plugin-contributed inspector panels (the framework-agnostic
  // render(el, atSeconds) contract) and the aggregated diagnostics strip.
  // Plugin-agnostic: it knows only the PluginHost, so any plugin's panels and
  // diagnostics appear here with no per-plugin code. The CSS below styles
  // only the generic default-renderer shapes (heading, key→value table,
  // transition log, diagnostics strip) every machine gets for free — a
  // plugin-specific VIEW (the keypad carriage, say) sets its own inline
  // styles on the DOM it builds (plugin-machines/src/panel.ts) rather than
  // relying on a matching class here, so this file never needs to know a
  // new view exists.
  import type { PluginHost } from '../plugins/host.js'

  const { host, playhead = 0, onSeek }: {
    host: PluginHost
    playhead?: number
    onSeek?: (t: number) => void
  } = $props()

  // bump on any surface change so $effect re-pulls panels/diagnostics
  let version = $state(0)
  $effect(() => {
    const unsub = host.onSurfacesChanged(() => { version++ })
    return unsub
  })

  const panels = $derived.by(() => { void version; return host.panels() })
  const diagnostics = $derived.by(() => { void version; return host.allDiagnostics() })

  // Imperatively (re)render each panel into its mount point on playhead/version change.
  const mounts = new Map<string, HTMLElement>()
  $effect(() => {
    void version
    const t = playhead
    for (const panel of panels) {
      const el = mounts.get(panel.id)
      if (el) panel.render(el, t)
    }
  })
  function mount(el: HTMLElement, panelId: string) {
    mounts.set(panelId, el)
    const panel = host.panels().find(p => p.id === panelId)
    if (panel) panel.render(el, playhead)
    return { destroy() { mounts.delete(panelId) } }
  }
</script>

<div class="state-panel">
  {#if panels.length === 0 && diagnostics.length === 0}
    <p class="empty">No active plugins contribute state. Load a document with a
      machine definition, or configure one, to see derived state here.</p>
  {/if}

  {#each panels as panel (panel.id)}
    <section class="panel-section">
      <div class="section-title">{panel.title}</div>
      <div class="panel-body" use:mount={panel.id}></div>
    </section>
  {/each}

  {#if diagnostics.length > 0}
    <section class="panel-section diagnostics">
      <div class="section-title">Diagnostics</div>
      {#each diagnostics as group (group.pluginId)}
        {#each group.items as d (d.message + (d.atSeconds ?? ''))}
          <button
            class="diag {d.severity}"
            title={d.annId ? `annotation ${d.annId}` : ''}
            onclick={() => { if (d.atSeconds !== undefined) onSeek?.(d.atSeconds) }}
          >
            <span class="sev">{d.severity === 'error' ? '✕' : d.severity === 'warning' ? '⚠' : 'ℹ'}</span>
            {#if d.atSeconds !== undefined}<span class="t">{d.atSeconds.toFixed(1)}s</span>{/if}
            <span class="msg">{d.message}</span>
          </button>
        {/each}
      {/each}
    </section>
  {/if}
</div>

<style>
  .state-panel { padding: 8px 10px; font-size: 13px; overflow-y: auto; height: 100%; }
  .empty { color: var(--color-text-muted); font-size: 12.5px; line-height: 1.5; }
  .panel-section { margin-bottom: 14px; }
  .section-title {
    font-size: 10.5px; text-transform: uppercase; letter-spacing: .06em;
    color: var(--color-text-muted); margin-bottom: 4px;
  }
  .panel-body :global(.machines-head) {
    margin: 8px 0 2px; font-size: 12px; font-weight: 600;
  }
  /* live now-view pinned while the transition log scrolls underneath */
  .panel-body :global(.machines-now) {
    position: sticky; top: -8px; z-index: 1;
    background: var(--color-bg-3, #f0f0f0);
    padding-bottom: 6px; border-bottom: 1px solid var(--color-border, #ddd);
  }
  .panel-body :global(table.machines-state) { width: 100%; border-collapse: collapse; }
  .panel-body :global(table.machines-state td) {
    padding: 1px 4px; font-family: ui-monospace, monospace; font-size: 12px; vertical-align: top;
  }
  .panel-body :global(td.k) { color: var(--color-text-muted); width: 45%; }
  .panel-body :global(.machines-empty) { color: var(--color-text-muted); font-size: 12px; }

  /* transition log */
  .panel-body :global(table.machines-log) { width: 100%; border-collapse: collapse; }
  .panel-body :global(table.machines-log td) {
    padding: 1px 4px; font-family: ui-monospace, monospace; font-size: 11.5px;
    border-bottom: 1px solid var(--color-border, rgba(128,128,128,.15));
  }
  .panel-body :global(table.machines-log td.t) { width: 3.5em; text-align: right; color: var(--color-text-muted); }
  .panel-body :global(table.machines-log td.k) { width: auto; }
  .panel-body :global(tr.future) { opacity: .45; }
  .panel-body :global(tr.seekable) { cursor: pointer; }
  .panel-body :global(tr.seekable:hover) { background: var(--color-bg-menu-hover); }

  .diag {
    display: flex; gap: 6px; align-items: baseline; width: 100%; text-align: left;
    background: none; border: none; padding: 2px 4px; cursor: pointer;
    font-size: 12px; color: inherit;
  }
  .diag:hover { background: var(--color-bg-menu-hover); }
  .diag .sev { flex: none; }
  .diag.error .sev { color: #c0392b; }
  .diag.warning .sev { color: #b07d00; }
  .diag .t { flex: none; color: var(--color-text-muted); font-family: ui-monospace, monospace; }
  .diag .msg { flex: 1; min-width: 0; }
</style>
