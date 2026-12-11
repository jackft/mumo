<script lang="ts">
  // The Audio processing window: settings for the spectrogram, voice-activity
  // detection and pitch tracking. Draggable by its header; it opens at its
  // default spot each time.
  import { AUDIO_MODELS, SPEC_PRESETS } from '@mumo/media-player'
  import type { createAudioAnalysis } from './audioAnalysis.svelte.js'

  let { open = $bindable(), audio, onvadoff }: {
    open: boolean
    audio: ReturnType<typeof createAudioAnalysis>
    /** Voice-activity detection was switched off: drop what it had found. */
    onvadoff: () => void
  } = $props()

  let tab = $state<'spectrogram' | 'vad' | 'pitch'>('spectrogram')
  // Drag position for the Audio-processing modal; null = default anchored spot (reset on each open).
  let pos = $state<{ x: number; y: number } | null>(null)
  function startDrag(e: MouseEvent) {
    if ((e.target as HTMLElement).closest('.spec-modal-close')) return  // let the close button work
    e.preventDefault()
    const modalEl = (e.currentTarget as HTMLElement).closest('.spec-modal') as HTMLElement | null
    if (!modalEl) return
    const rect = modalEl.getBoundingClientRect()
    const startX = e.clientX, startY = e.clientY
    const origX = rect.left, origY = rect.top
    pos = { x: origX, y: origY }
    const onMove = (ev: MouseEvent) => { pos = { x: origX + (ev.clientX - startX), y: origY + (ev.clientY - startY) } }
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp) }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  $effect.pre(() => { if (open) pos = null })
</script>

{#if open}
  <button class="spec-modal-backdrop" onclick={() => open = false} aria-label="Close"></button>
  <div class="spec-modal" role="dialog" aria-modal="true"
    style={pos ? `left:${pos.x}px; top:${pos.y}px; transform:none;` : ''}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="spec-modal-header" onmousedown={startDrag}>
      <span>Audio processing</span>
      <button class="spec-modal-close" aria-label="Close" onclick={() => open = false}>✕</button>
    </div>
    <div class="spec-modal-tabs" role="tablist">
      {#each AUDIO_MODELS ? [['spectrogram', 'Spectrogram'], ['vad', 'VAD'], ['pitch', 'Pitch']] : [['spectrogram', 'Spectrogram'], ['pitch', 'Pitch']] as [id, label] (id)}
        <button type="button" role="tab" class="spec-modal-tab" class:spec-modal-tab-active={tab === id}
          aria-selected={tab === id}
          onclick={() => tab = id as typeof tab}>{label}</button>
      {/each}
    </div>
    <div class="spec-modal-body">
      {#snippet numCombo(id: string, label: string, unit: string, displayVal: string, opts: string[], onval: (v: string) => void)}
        <div class="spec-modal-row">
          <label class="spec-modal-label" for={id}>{label}{unit ? ` (${unit})` : ''}</label>
          <div class="spec-combo-wrap">
            <input id={id} class="spec-combo-input" type="text" value={displayVal}
              onchange={(e) => onval(e.currentTarget.value)}
              onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
            <div class="spec-combo-arrow">
              <select class="spec-combo-select" aria-label={label}
                onchange={(e) => { onval(e.currentTarget.value); e.currentTarget.value = '' }}>
                <option value="" disabled selected></option>
                {#each opts as o (o)}<option value={o}>{o}</option>{/each}
              </select>
              <span class="spec-combo-chevron" aria-hidden="true">▾</span>
            </div>
          </div>
        </div>
      {/snippet}

      {#if tab === 'spectrogram'}
        <div class="spec-modal-section-label">Band</div>
        {#each SPEC_PRESETS as p (p.label)}
          {@const active = p.windowLengthSec === audio.spectrogramSettings.windowLengthSec && p.hopSec === audio.spectrogramSettings.hopSec && p.maxFreqHz === audio.spectrogramSettings.maxFreqHz}
          <button type="button" class="spec-modal-radio-row" onclick={() => audio.applySpectrogramSettings({ ...p })}>
            <span class="spec-radio" class:on={active}></span>{p.label}
          </button>
        {/each}
        <div class="spec-modal-divider"></div>
        <div class="spec-modal-section-label">Custom</div>

        {@render numCombo('spec-window-length', 'Window', 'ms',
          String(audio.spectrogramSettings.windowLengthSec * 1000),
          ['5', '10', '15', '20', '25', '50'],
          v => { const n = parseFloat(v); if (n > 0) audio.applySpectrogramSettings({ ...audio.spectrogramSettings, windowLengthSec: n / 1000 }) }
        )}
        {@render numCombo('spec-time-step', 'Hop', 'ms',
          String(audio.spectrogramSettings.hopSec * 1000),
          ['1', '2', '2.5', '5', '10', '20'],
          v => { const n = parseFloat(v); if (n > 0) audio.applySpectrogramSettings({ ...audio.spectrogramSettings, hopSec: n / 1000 }) }
        )}
        {@render numCombo('spec-min-freq', 'Min freq', 'Hz',
          String(audio.spectrogramSettings.viewMinHz),
          ['0', '50', '100', '200', '500', '1000'],
          v => { const n = parseInt(v); if (n >= 0 && n < audio.spectrogramSettings.maxFreqHz) audio.applySpectrogramSettings({ ...audio.spectrogramSettings, viewMinHz: n }) }
        )}
        {@render numCombo('spec-max-freq', 'Max freq', 'Hz',
          String(audio.spectrogramSettings.maxFreqHz),
          ['4000', '5000', '5500', '8000', '12000', '22050'],
          v => { const n = parseInt(v); if (n > audio.spectrogramSettings.viewMinHz) audio.applySpectrogramSettings({ ...audio.spectrogramSettings, maxFreqHz: n }) }
        )}
        {@render numCombo('spec-dynamic-range', 'Dyn. range', 'dB',
          String(audio.spectrogramSettings.dynamicRangeDb),
          ['40', '50', '60', '70', '80', '90', '100'],
          v => { const n = parseInt(v); if (n > 0) audio.applySpectrogramSettings({ ...audio.spectrogramSettings, dynamicRangeDb: n }) }
        )}
        {@render numCombo('spec-gamma', 'Gamma', '',
          String(audio.spectrogramSettings.gamma),
          ['1.0', '1.2', '1.5', '1.7', '2.0', '2.5'],
          v => { const n = parseFloat(v); if (n > 0) audio.applySpectrogramSettings({ ...audio.spectrogramSettings, gamma: n }) }
        )}
        {@render numCombo('spec-preemph', 'Pre-emphasis', 'dB/oct',
          String(audio.spectrogramSettings.preEmphasisDbPerOct),
          ['0', '6', '9', '12'],
          v => { const n = parseFloat(v); if (n >= 0) audio.applySpectrogramSettings({ ...audio.spectrogramSettings, preEmphasisDbPerOct: n }) }
        )}

        <div class="spec-modal-row">
          <label class="spec-modal-label" for="spec-scale">Scale</label>
          <select id="spec-scale" class="spec-modal-sel" value={audio.spectrogramSettings.scale}
            onchange={(e) => audio.applySpectrogramSettings({ ...audio.spectrogramSettings, scale: e.currentTarget.value as 'mel' | 'linear' })}>
            <option value="mel">Mel</option>
            <option value="linear">Linear</option>
          </select>
        </div>
        <div class="spec-modal-row">
          <span class="spec-modal-label">Mono mix</span>
          <button type="button" class="spec-modal-checkbtn" aria-label="Mono mix"
            onclick={() => audio.applySpectrogramSettings({ ...audio.spectrogramSettings, monoMix: !audio.spectrogramSettings.monoMix })}>
            <span class="mb-check" class:mb-checked={audio.spectrogramSettings.monoMix}></span>
          </button>
        </div>
        {#if audio.spectrogramSettings.scale === 'mel'}
          {@render numCombo('spec-mel-bands', 'Mel bands', '',
            String(audio.spectrogramSettings.melBands),
            ['40', '60', '80', '128'],
            v => { const n = parseInt(v); if (n > 0) audio.applySpectrogramSettings({ ...audio.spectrogramSettings, melBands: n }) }
          )}
        {/if}

      {:else if tab === 'vad'}
        <div class="spec-modal-row">
          <span class="spec-modal-label">Voice activity (VAD)</span>
          <button type="button" class="spec-modal-checkbtn" aria-label="Voice activity detection"
            onclick={() => {
              audio.vadEnabled = !audio.vadEnabled
              if (audio.vadEnabled) audio.maybeComputeVad()
              else { audio.vadComputed = false; audio.vadComputing = false; audio.vadProgress = null; onvadoff() }
            }}>
            <span class="mb-check" class:mb-checked={audio.vadEnabled}></span>
          </button>
        </div>

        {#if audio.vadEnabled}
          <div class="spec-modal-divider"></div>
          {@render numCombo('vad-threshold', 'Threshold', '',
            String(audio.vadSettings.positiveThreshold),
            ['0.2', '0.25', '0.3', '0.4', '0.5', '0.6'],
            v => { const n = parseFloat(v); if (n > 0 && n < 1) audio.applyVadSettings({ ...audio.vadSettings, positiveThreshold: n, negativeThreshold: Math.max(0.05, n - 0.1) }) }
          )}
          {@render numCombo('vad-pause', 'Split pause', 'ms',
            String(audio.vadSettings.redemptionMs),
            ['100', '150', '250', '400', '700', '1400'],
            v => { const n = parseInt(v); if (n > 0) audio.applyVadSettings({ ...audio.vadSettings, redemptionMs: n }) }
          )}
          {@render numCombo('vad-min-speech', 'Min speech', 'ms',
            String(audio.vadSettings.minSpeechMs),
            ['100', '150', '250', '400', '600'],
            v => { const n = parseInt(v); if (n > 0) audio.applyVadSettings({ ...audio.vadSettings, minSpeechMs: n }) }
          )}
        {/if}

      {:else if tab === 'pitch'}
        <div class="spec-modal-row">
          <label class="spec-modal-label" for="pitch-backend">Algorithm</label>
          <select id="pitch-backend" class="spec-modal-sel" value={audio.pitchSettings.backend}
            onchange={(e) => audio.applyPitchDetect({ backend: e.currentTarget.value as 'yin' | 'swiftf0' })}>
            <option value="yin">YIN (fast)</option>
            {#if AUDIO_MODELS}<option value="swiftf0">SwiftF0 (robust)</option>{/if}
          </select>
        </div>
        {@render numCombo('pitch-confidence', 'Confidence', '',
          String(audio.pitchSettings.confidenceThreshold),
          ['0.3', '0.4', '0.5', '0.6', '0.7', '0.8'],
          v => { const n = parseFloat(v); if (n >= 0 && n <= 1) audio.applyPitchFilter({ confidenceThreshold: n }) }
        )}
        {@render numCombo('pitch-min-hz', 'Min freq', 'Hz',
          String(audio.pitchSettings.minHz),
          ['50', '65', '75', '100'],
          v => { const n = parseInt(v); if (n > 0) audio.applyPitchFilter({ minHz: n }) }
        )}
        {@render numCombo('pitch-max-hz', 'Max freq', 'Hz',
          String(audio.pitchSettings.maxHz),
          ['300', '400', '500', '600', '800'],
          v => { const n = parseInt(v); if (n > 0) audio.applyPitchFilter({ maxHz: n }) }
        )}
        {#if audio.pitchSettings.backend === 'yin'}
          {@render numCombo('pitch-threshold', 'Threshold', '',
            String(audio.pitchSettings.threshold),
            ['0.1', '0.15', '0.2', '0.25'],
            v => { const n = parseFloat(v); if (n > 0 && n < 1) audio.applyPitchDetect({ threshold: n }) }
          )}
        {/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .spec-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 200;
    background: transparent; border: none; padding: 0; cursor: default;
  }
  .spec-modal {
    position: fixed;
    top: 12vh;
    left: 50%;
    transform: translateX(-50%);
    z-index: 201;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-dialog);
    box-shadow: 0 8px 32px rgba(0,0,0,0.18);
    min-width: 280px;
    font-size: var(--font-sm);
  }
  .spec-modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid var(--color-border);
    font-weight: 600;
    cursor: move;
    user-select: none;
  }
  .spec-modal-close {
    background: none;
    border: none;
    cursor: pointer;
    font-size: var(--font-sm);
    color: var(--color-text-light);
    padding: 2px 4px;
  }
  .spec-modal-close:hover { color: var(--color-text-1); }
  .spec-modal-tabs {
    display: flex;
    background: var(--color-bg-4);
    border-bottom: 1px solid var(--color-border);
  }
  .spec-modal-tab {
    flex: 1;
    padding: 0.5rem 0.2rem;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    font: inherit;
    font-size: var(--font-xs);
    font-weight: 500;
    color: var(--color-text-muted);
    cursor: pointer;
    white-space: nowrap;
  }
  .spec-modal-tab:hover { color: var(--color-text-2); background: var(--color-bg-2); }
  .spec-modal-tab-active {
    color: var(--color-primary);
    border-bottom-color: var(--color-primary);
    background: var(--color-bg-0);
    font-weight: 600;
  }
  .spec-modal-body {
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-height: 300px;
    max-height: 72vh;
    overflow-y: auto;
  }
  .spec-modal-radio-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-sm);
    padding: 5px 8px;
    font: inherit;
    font-size: var(--font-sm);
    color: inherit;
    cursor: pointer;
  }
  .spec-modal-radio-row:hover { background: var(--color-bg-2); }
  .spec-modal-section-label {
    font-size: var(--font-2xs);
    font-weight: 600;
    color: var(--color-text-light);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-bottom: 2px;
  }
  .spec-modal-divider {
    border-top: 1px solid var(--color-border);
    margin: 4px 0;
  }
  .spec-modal-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .spec-modal-label {
    width: 110px;
    color: var(--color-text-3);
    flex-shrink: 0;
    font-size: var(--font-xs);
  }
  .spec-modal-checkbtn { border: none; background: none; padding: 0; margin: 0; cursor: pointer; display: inline-flex; align-items: center; }
  .spec-modal-checkbtn .mb-check { margin-left: 0; }
  .spec-modal-sel {
    flex: 1;
    font-size: var(--font-xs);
    padding: 3px 5px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg-0);
    color: inherit;
  }
  .spec-combo-wrap {
    flex: 1;
    display: inline-flex;
    align-items: stretch;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg-0);
    font-size: var(--font-xs);
    overflow: hidden;
    height: 24px;
  }
  .spec-combo-wrap:focus-within { border-color: var(--color-primary); outline: 1px solid var(--color-primary); }
  .spec-combo-input {
    flex: 1;
    min-width: 0;
    padding: 2px 5px;
    border: none;
    background: transparent;
    font-size: inherit;
    font-family: inherit;
    font-variant-numeric: tabular-nums;
    color: inherit;
    outline: none;
  }
  .spec-combo-arrow {
    position: relative;
    display: flex;
    align-items: center;
    border-left: 1px solid var(--color-border);
    background: var(--color-bg-2);
    padding: 0 4px;
  }
  .spec-combo-select {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
    width: 100%;
  }
  .spec-combo-chevron {
    font-size: 0.6rem;
    color: var(--color-text-3);
    pointer-events: none;
    line-height: 1;
  }
  .spec-radio {
    width: 12px;
    height: 12px;
    border: 1.5px solid var(--color-text-placeholder);
    border-radius: 50%;
    box-sizing: border-box;
    flex-shrink: 0;
    position: relative;
  }
  .spec-radio.on { border-color: var(--color-primary); }
  .spec-radio.on::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-primary);
    transform: translate(-50%, -50%);
  }
</style>
