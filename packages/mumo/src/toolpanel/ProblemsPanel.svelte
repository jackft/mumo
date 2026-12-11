<script lang="ts">
  // Problems plugins report (PluginContext.diagnostics), from all of them in
  // one place. Clicking one goes to where it is: its annotation, or its time.
  import type { PluginHost } from '@mumo/plugin-host'

  const { host, onSeek, onNavigateAnnotation }: {
    host: PluginHost
    onSeek?: (t: number) => void
    onNavigateAnnotation?: (id: string, atSeconds?: number) => void
  } = $props()

  let diagnostics = $state.raw<ReturnType<PluginHost['allDiagnostics']>>([])
  $effect(() => {
    diagnostics = host.allDiagnostics()
    return host.onSurfacesChanged(() => { diagnostics = host.allDiagnostics() })
  })
</script>

<div class="problems-panel">
  {#each diagnostics as group (group.pluginId)}
    {#each group.items as d (d.message + (d.atSeconds ?? ''))}
      <button
        class="diag {d.severity}"
        title={d.annId ? `annotation ${d.annId}` : ''}
        onclick={() => {
          if (d.annId) onNavigateAnnotation?.(d.annId, d.atSeconds)
          else if (d.atSeconds !== undefined) onSeek?.(d.atSeconds)
        }}
      >
        <span class="sev">{d.severity === 'error' ? '✕' : d.severity === 'warning' ? '⚠' : 'ℹ'}</span>
        {#if d.atSeconds !== undefined}<span class="t">{d.atSeconds.toFixed(1)}s</span>{/if}
        <span class="msg">{d.message}</span>
      </button>
    {/each}
  {/each}
</div>

<style>
  .problems-panel { padding: 8px 10px; font-size: var(--font-sm); }
  .diag {
    display: flex; gap: 6px; align-items: baseline; width: 100%; text-align: left;
    background: none; border: none; padding: 2px 4px; cursor: pointer;
    font-size: var(--font-xs); color: inherit;
  }
  .diag:hover { background: var(--color-bg-menu-hover); }
  .diag .sev { flex: none; }
  .diag.error .sev { color: var(--color-danger); }
  .diag.warning .sev { color: var(--color-status-warn); }
  .diag .t { flex: none; color: var(--color-text-muted); font-family: ui-monospace, monospace; }
  .diag .msg { flex: 1; min-width: 0; }
</style>
