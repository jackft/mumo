<script lang="ts">
  import { getSession } from '../session.svelte.js'
  // The two popup menus for images in the transcript — what to put in an
  // empty image slot, and how to fill a visualization block — and the crop
  // dialog a screenshot goes through.
  import { clampToViewport } from '../ui/domActions.js'
  import ImageCropDlg from '../dialogs/ImageCropDlg.svelte'
  import type { createImageTools } from './imageTools.svelte.js'

  const { images }: {
    images: ReturnType<typeof createImageTools>
  } = $props()
  const session = getSession()
  const mediaSignals = $derived(session.mediaSignals)
</script>

{#if images.vizMenu}
  <button class="img-menu-backdrop" onclick={() => images.vizMenu = null} aria-label="Close menu"></button>
  <div
    class="img-menu"
    style="left:{images.vizMenu.x}px; top:{images.vizMenu.y}px"
    role="menu"
    use:clampToViewport
  >
    {#if images.vizMenu.vizType === 'spectrogram-clip'}
      {@const spectChannels = mediaSignals.filter(s => s.kind === 'spectrogram')}
      <div class="viz-menu-time-row">
        <input type="number" class="viz-menu-time-input" step="0.001" min="0" placeholder="start"
          value={images.vizMenu.editStart ?? ''}
          oninput={(e) => { if (images.vizMenu) images.vizMenu = { ...images.vizMenu, editStart: parseFloat((e.target as HTMLInputElement).value) || null } }}
        />
        <span class="viz-menu-time-sep">–</span>
        <input type="number" class="viz-menu-time-input" step="0.001" min="0" placeholder="end"
          value={images.vizMenu.editEnd ?? ''}
          oninput={(e) => { if (images.vizMenu) images.vizMenu = { ...images.vizMenu, editEnd: parseFloat((e.target as HTMLInputElement).value) || null } }}
        />
        <span class="viz-menu-time-unit">s</span>
      </div>
      {#if spectChannels.length > 1}
        <div class="viz-menu-channel-row">
          <label class="viz-menu-channel-label" for="viz-menu-channel">Channel</label>
          <select
            id="viz-menu-channel"
            class="viz-menu-channel-select"
            value={images.vizMenu.channelId}
            onchange={(e) => { if (images.vizMenu) images.vizMenu = { ...images.vizMenu, channelId: (e.target as HTMLSelectElement).value } }}
          >
            {#each spectChannels as ch (ch.id)}
              <option value={ch.id}>{ch.label}</option>
            {/each}
          </select>
        </div>
      {/if}
      <button class="img-menu-item" role="menuitem"
        disabled={images.vizMenu.editStart == null || images.vizMenu.editEnd == null}
        onclick={() => { const m = images.vizMenu!; images.vizMenu = null; if (m.editStart != null && m.editEnd != null) void images.generateSpectForViz(m.vizId, m.channelId, m.editStart, m.editEnd) }}
      >Generate spectrogram clip</button>
    {:else}
      <button class="img-menu-item" role="menuitem" onclick={() => images.vizMenu = null}>No actions for type "{images.vizMenu.vizType}"</button>
    {/if}
  </div>
{/if}

{#if images.menu}
  <button class="img-menu-backdrop" onclick={() => images.menu = null} aria-label="Close menu"></button>
  <div
    class="img-menu"
    style="left:{images.menu.x}px; top:{images.menu.y}px"
    role="menu"
    tabindex="0"
    use:clampToViewport
    use:images.focusFirstMenuItem
    onkeydown={images.onMenuKeydown}
  >
    <button class="img-menu-item" role="menuitem" onclick={() => void images.screenshotFull()}>Full pattern screenshot</button>
    <button class="img-menu-item" role="menuitem" onclick={() => void images.screenshotCrop()}>Select region…</button>
    <hr class="img-menu-sep" />
    <button class="img-menu-item" role="menuitem" onclick={() => void images.upload()}>Upload image…</button>
  </div>
{/if}

{#if images.cropBlob}
  <ImageCropDlg
    frameBlob={images.cropBlob}
    onConfirm={blob => void images.onCropConfirm(blob)}
    onCancel={() => { images.cropBlob = null; images.pendingCropId = '' }}
  />
{/if}

<style>
  .img-menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 199;
    background: transparent; border: none; padding: 0; cursor: default;
  }
  .img-menu {
    position: fixed;
    z-index: 200;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-menu);
    padding: 4px 0;
    min-width: 180px;
    box-shadow: var(--shadow-menu);
  }
  .img-menu-item {
    display: block;
    width: 100%;
    padding: 0.4rem 0.9rem;
    background: none;
    border: none;
    font-size: var(--font-md);
    text-align: left;
    cursor: pointer;
  }
  .img-menu-item:hover,
  .img-menu-item:focus { background: var(--color-bg-menu-hover); outline: none; }
  .img-menu-sep { border: none; border-top: 1px solid var(--color-border); margin: 4px 0; }
  .img-menu-item:disabled { opacity: 0.4; cursor: default; }
  .viz-menu-time-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0.4rem 0.7rem;
    border-bottom: 1px solid var(--color-border);
  }
  .viz-menu-time-input {
    width: 70px;
    font-size: var(--font-sm);
    padding: 2px 4px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-xs);
    background: var(--color-bg-0);
    color: var(--color-text-1);
    min-width: 0;
  }
  .viz-menu-time-sep { font-size: var(--font-sm); color: var(--color-text-3); }
  .viz-menu-time-unit { font-size: var(--font-sm); color: var(--color-text-3); }
  .viz-menu-channel-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.3rem 0.9rem;
    border-bottom: 1px solid var(--color-border);
  }
  .viz-menu-channel-label { font-size: var(--font-sm); color: var(--color-text-3); white-space: nowrap; }
  .viz-menu-channel-select { font-size: var(--font-sm); flex: 1; min-width: 0; }
</style>
