<script lang="ts">
  import type { MediaEntry } from './linked-media-types.js'

  const {
    open,
    entries,
    onClose,
    onLink,
    onLoad,
    onRemove,
    onOffsetChange,
  }: {
    open: boolean
    entries: MediaEntry[]
    onClose: () => void
    onLink: () => void
    onLoad: (id: string) => void
    onRemove: (id: string) => void
    onOffsetChange: (id: string, offsetSec: number) => void
  } = $props()
</script>

{#if open}
  <button class="lmd-backdrop" onclick={onClose} aria-label="Close"></button>
  <div class="lmd-panel">
    <div class="lmd-header">
      <span>Linked media files</span>
      <button class="lmd-close" aria-label="Close" onclick={onClose}>✕</button>
    </div>

    <div class="lmd-body">
      {#if entries.length === 0}
        <p class="lmd-empty">No media linked.</p>
      {:else}
        <div class="lmd-grid">
          {#each entries as entry (entry.id)}
            <span class="lmd-name" class:lmd-name-unloaded={entry.kind === 'unloaded'} class:lmd-name-missing={entry.kind === 'missing'} title={entry.id}>{entry.name}</span>
            <span class="lmd-status" class:lmd-status-missing={entry.kind === 'missing'}>
              {#if entry.kind === 'missing'}⚠ not found{:else if entry.kind === 'unloaded'}not loaded{/if}
            </span>
            <label class="lmd-offset-label">
              Offset (s)
              <input class="lmd-offset" type="number" step="0.01"
                value={entry.offsetSec}
                oninput={(e) => onOffsetChange(entry.id, parseFloat((e.currentTarget as HTMLInputElement).value) || 0)}
              />
            </label>
            <div class="lmd-actions">
              {#if entry.kind === 'unloaded' || entry.kind === 'missing'}
                <button class="lmd-load" onclick={() => onLoad(entry.id)}>Locate</button>
              {/if}
              <button class="lmd-remove" onclick={() => onRemove(entry.id)}>Remove</button>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <div class="lmd-footer">
      <button class="lmd-link-btn" onclick={onLink}>+ Link media file…</button>
    </div>
  </div>
{/if}

<style>
  .lmd-backdrop {
    position: fixed; inset: 0; z-index: var(--z-modal);
    background: transparent; border: none; padding: 0; cursor: default;
  }
  .lmd-panel {
    position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
    background: var(--color-bg-0); border: 1px solid var(--color-border); border-radius: var(--radius-dialog);
    min-width: 420px; max-width: 580px; z-index: calc(var(--z-modal) + 1);
    box-shadow: 0 4px 24px rgba(0,0,0,.12);
    color: var(--color-text-1); font-size: var(--font-sm);
  }
  .lmd-header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 10px 14px; border-bottom: 1px solid var(--color-border-strong); font-weight: 600;
    cursor: move; user-select: none;
  }
  .lmd-close {
    background: none; border: none; cursor: pointer; opacity: 0.45; font-size: var(--font-base); color: var(--color-text-1);
  }
  .lmd-close:hover { opacity: 0.9; }
  .lmd-body { padding: 10px 14px; }
  .lmd-empty { opacity: 0.5; font-size: var(--font-sm); margin: 0; }

  .lmd-grid {
    display: grid;
    grid-template-columns: 1fr auto auto auto;
    align-items: center;
    column-gap: 10px;
    row-gap: 8px;
  }
  .lmd-name {
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    color: var(--color-text-2); font-size: var(--font-xs); min-width: 0;
  }
  .lmd-name-unloaded { color: var(--color-text-light); font-style: italic; }
  .lmd-name-missing  { color: var(--color-danger-text); font-style: italic; }
  .lmd-status {
    font-size: var(--font-2xs); color: var(--color-text-muted); white-space: nowrap;
    border: 1px solid transparent; border-radius: 8px; padding: 1px 5px;
  }
  .lmd-status:not(:empty) { border-color: var(--color-border-strong); }
  .lmd-status-missing { color: var(--color-danger-text); border-color: var(--color-danger-border); background: var(--color-danger-light); }
  .lmd-offset-label {
    display: flex; align-items: center; gap: 4px;
    white-space: nowrap; color: var(--color-text-3); font-size: var(--font-xs);
  }
  .lmd-offset {
    width: 62px; font-size: var(--font-xs); background: var(--color-bg-0);
    border: 1px solid var(--color-border); border-radius: var(--radius-xs); padding: 2px 4px; color: var(--color-text-1);
  }
  .lmd-actions {
    display: flex; gap: 4px; justify-content: flex-end;
  }
  .lmd-load {
    background: none; border: 1px solid var(--color-primary-dark); border-radius: var(--radius-xs);
    color: var(--color-primary-dark); cursor: pointer; padding: 2px 8px; font-size: var(--font-2xs); white-space: nowrap;
  }
  .lmd-load:hover { background: var(--color-primary-light); }
  .lmd-remove {
    background: none; border: 1px solid var(--color-danger-border); border-radius: var(--radius-xs);
    color: var(--color-danger-text); cursor: pointer; padding: 2px 8px; font-size: var(--font-2xs); white-space: nowrap;
  }
  .lmd-remove:hover { background: var(--color-danger-text); color: var(--color-on-accent); }
  .lmd-footer { padding: 10px 14px; border-top: 1px solid var(--color-border-strong); }
  .lmd-link-btn {
    background: none; border: 1px solid var(--color-primary-dark); border-radius: var(--radius-sm);
    padding: 5px 14px; cursor: pointer; font-size: var(--font-xs); width: 100%; color: var(--color-primary-dark);
  }
  .lmd-link-btn:hover { background: var(--color-primary-light); }
</style>
