<script lang="ts">
  // Manage runtime-loaded user plugins (@mumo/plugin-host's userPlugins). Same
  // callback-props idiom as EntitiesDlg: the dialog never touches the
  // manager/store directly, the parent owns open-state and wiring. Rows are
  // the manager's statuses — machine-level entries (the persistent registry)
  // plus any env-level plugins provided by the current document's trusted
  // project directory (read-only here except Reload; they're managed by
  // that directory's mumo.plugins.json, so the escape hatch is revoking the
  // folder's trust, not removing individual rows).
  import type { UserPluginStatus } from '@mumo/plugin-host'
  import { PLUGIN_API_VERSION } from '@mumo/plugin-api'

  const {
    statuses, missing = [], onadd, onreload, ontoggle, onremove, onrevoketrust, onclose,
  }: {
    statuses: UserPluginStatus[]
    /** Plugin ids the open document expects that are not loaded. */
    missing?: string[]
    onadd: () => void
    onreload: (key: string) => void
    ontoggle: (key: string, enabled: boolean) => void
    onremove: (key: string) => void
    onrevoketrust: (dir: string) => void
    onclose: () => void
  } = $props()

  const machineRows = $derived(statuses.filter(s => s.origin === 'machine'))
  const envRows = $derived(statuses.filter(s => s.origin === 'env'))

  function dirOf(path: string): string {
    const sep = path.includes('\\') ? '\\' : '/'
    return path.slice(0, path.lastIndexOf(sep))
  }

  function displayName(s: UserPluginStatus): string {
    return s.pluginName ?? s.entry.name
  }

  function origin(s: UserPluginStatus): string {
    return s.entry.path ?? 'stored source'
  }
</script>

<button class="dlg-backdrop" onclick={onclose} oncontextmenu={(e) => e.preventDefault()} aria-label="Close dialog"></button>
<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="plugins-dlg-title" tabindex="-1">
  <div class="dlg-header">
    <h3 id="plugins-dlg-title">Plugins</h3>
    <button class="close-btn" onclick={onclose} aria-label="Close">✕</button>
  </div>

  <div class="dlg-body plugins-body">
    {#if missing.length > 0}
      <div class="missing">
        <strong>This document expects {missing.length === 1 ? 'a plugin that is' : 'plugins that are'} not loaded:</strong>
        {#each missing as id (id)}<code>{id}</code>{/each}
        <span>Its data is kept and stays editable as plain annotations; the plugin's lanes and panels are absent until you add it.</span>
      </div>
    {/if}

    <p class="hint">
      A plugin is one .js file: <code>export default &#123; id, apiVersion: {PLUGIN_API_VERSION}, activate(ctx) &#125;</code>.
      It can import <code>@mumo/plugin-api</code>, <code>@mumo/core</code> and <code>@mumo/symbolic-parser</code>; bundle anything else into the file.
      Plugins run with full access to the app. See <code>plugins/examples/example-plugin.js</code>.
    </p>

    {#if machineRows.length === 0 && envRows.length === 0}
      <p class="empty">No plugins yet.</p>
    {/if}

    {#if machineRows.length > 0}
      <div class="section-label">Installed (this machine)</div>
      {#each machineRows as s (s.key)}
        <div class="plugin-row" class:row-error={s.state === 'error'}>
          <div class="plugin-main">
            <span class="plugin-name">{displayName(s)}</span>
            {#if s.pluginId}<span class="plugin-id">#{s.pluginId}</span>{/if}
            <span class="status status-{s.state}">{s.state}</span>
            <span class="plugin-origin" title={origin(s)}>{origin(s)}</span>
          </div>
          {#if s.error}<div class="plugin-error">{s.error}</div>{/if}
          <div class="plugin-actions">
            <button onclick={() => onreload(s.key)} title={s.entry.path ? 'Re-import from disk' : 'Pick the (edited) file again and re-import'}>Reload</button>
            <button onclick={() => ontoggle(s.key, s.state === 'disabled')}>{s.state === 'disabled' ? 'Enable' : 'Disable'}</button>
            <button class="danger" onclick={() => onremove(s.key)}>Remove</button>
          </div>
        </div>
      {/each}
    {/if}

    {#if envRows.length > 0}
      <div class="section-label">From the document's folder (mumo.plugins.json)</div>
      {#each envRows as s (s.key)}
        <div class="plugin-row" class:row-error={s.state === 'error'}>
          <div class="plugin-main">
            <span class="plugin-name">{displayName(s)}</span>
            {#if s.pluginId}<span class="plugin-id">#{s.pluginId}</span>{/if}
            <span class="status status-{s.state}">{s.state}</span>
            <span class="plugin-origin" title={origin(s)}>{origin(s)}</span>
          </div>
          {#if s.error}<div class="plugin-error">{s.error}</div>{/if}
          <div class="plugin-actions">
            <button onclick={() => onreload(s.key)} title="Re-import from disk">Reload</button>
            {#if s.entry.path}
              <button class="danger" onclick={() => onrevoketrust(dirOf(s.entry.path!))} title="Forget this folder's trust decision and unload its plugins">Revoke folder trust</button>
            {/if}
          </div>
        </div>
      {/each}
    {/if}

    <div class="add-row">
      <button class="add-btn" onclick={onadd}>+ Add plugin…</button>
    </div>
  </div>
</div>

<style>
  .plugins-body { display: flex; flex-direction: column; gap: 8px; min-width: 480px; max-width: 640px; }
  .hint { font-size: var(--font-xs); color: var(--color-text-muted); margin: 0 0 4px; line-height: 1.5; }
  .hint code { font-size: var(--font-2xs); }
  .empty { font-size: var(--font-sm); color: var(--color-text-muted); }

  .section-label {
    font-size: var(--font-2xs); text-transform: uppercase; letter-spacing: .05em;
    color: var(--color-text-muted); margin-top: 4px;
  }

  .plugin-row {
    border: 1px solid var(--color-border); border-radius: var(--radius-sm);
    padding: 8px 10px; display: flex; flex-direction: column; gap: 5px;
  }
  .plugin-row.row-error { border-color: var(--color-danger); }

  .plugin-main { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
  .plugin-name { font-weight: 600; font-size: var(--font-sm); }
  .plugin-id { font-family: ui-monospace, monospace; font-size: var(--font-2xs); color: var(--color-text-muted); }
  .plugin-origin {
    font-family: ui-monospace, monospace; font-size: var(--font-2xs); color: var(--color-text-muted);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-left: auto; max-width: 45%;
  }
  .status {
    font-size: var(--font-2xs); text-transform: uppercase; letter-spacing: .04em;
    padding: 1px 6px; border-radius: 8px;
  }
  .status-loaded { background: var(--color-success-light); color: var(--color-success-text); }
  .status-error { background: var(--color-danger-light); color: var(--color-danger); }
  .status-disabled { background: var(--color-bg-4); color: var(--color-text-muted); }

  .plugin-error {
    font-size: var(--font-xs); color: var(--color-danger);
    font-family: ui-monospace, monospace; white-space: pre-wrap; word-break: break-word;
  }

  .plugin-actions { display: flex; gap: 6px; }
  .plugin-actions button {
    font-size: var(--font-xs); padding: 2px 9px; cursor: pointer;
    border: 1px solid var(--color-border); border-radius: var(--radius-xs);
    background: var(--color-bg-0); color: var(--color-text-1);
  }
  .plugin-actions button:hover { background: var(--color-bg-menu-hover); }
  .plugin-actions button.danger:hover { background: var(--color-danger-light); color: var(--color-danger); }

  .add-row { margin-top: 4px; }
  .add-btn {
    font-size: var(--font-xs); padding: 4px 12px; cursor: pointer;
    border: 1px solid var(--color-border-strong); border-radius: var(--radius-xs);
    background: var(--color-bg-0); color: var(--color-text-1);
  }
  .add-btn:hover { border-color: var(--color-primary); color: var(--color-primary); }
  .missing {
    display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline;
    padding: 8px 10px; margin-bottom: 10px; font-size: var(--font-xs);
    border: 1px solid var(--color-warn-border); background: var(--color-warn-bg); color: var(--color-warn-text);
  }
  .missing span { flex-basis: 100%; }
</style>
