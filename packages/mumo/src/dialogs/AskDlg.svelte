<script lang="ts">
  import { ask, settleAsk } from '../shell/ask.svelte.js'

  const request = $derived(ask.current)
  let text = $state('')
  let confirmBtn: HTMLButtonElement | undefined = $state()
  let input: HTMLInputElement | undefined = $state()

  $effect(() => {
    if (!request) return
    text = request.value
    // Focus after the new request has rendered.
    queueMicrotask(() => {
      if (request.kind === 'text') { input?.focus(); input?.select() }
      else confirmBtn?.focus()
    })
  })

  function cancel() { settleAsk(request?.kind === 'notify' ? true : request?.kind === 'text' ? null : false) }
  function confirm() { settleAsk(request?.kind === 'text' ? text : true) }

  // Capture phase, so this dialog — always the topmost thing on screen —
  // gets Escape and Enter before the app's own shortcuts do.
  function onKeydown(e: KeyboardEvent) {
    if (!request) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
    else if (e.key === 'Enter' && request.kind === 'text') { e.preventDefault(); e.stopPropagation(); confirm() }
  }
</script>

<svelte:window onkeydowncapture={onKeydown} />

{#if request}
  <button class="dlg-backdrop ask-backdrop" onclick={cancel} aria-label="Close dialog"></button>
  <div class="dlg ask-dlg" role="alertdialog" aria-modal="true" aria-labelledby={request.title ? 'ask-title' : undefined} aria-describedby="ask-message">
    {#if request.title}<h3 id="ask-title">{request.title}</h3>{/if}
    <p id="ask-message" class="ask-message">{request.message}</p>
    {#if request.kind === 'text'}
      <input type="text" bind:this={input} bind:value={text} placeholder={request.placeholder} aria-label={request.message} />
    {/if}
    <div class="dlg-actions">
      {#if request.kind !== 'notify'}
        <button onclick={cancel}>{request.cancelLabel}</button>
      {/if}
      {#if request.altLabel}
        <button onclick={() => settleAsk('alt')}>{request.altLabel}</button>
      {/if}
      <button bind:this={confirmBtn} class={request.danger ? 'danger' : 'primary'} onclick={confirm}>{request.confirmLabel}</button>
    </div>
  </div>
{/if}

<style>
  /* Above any dialog that asked the question. */
  .ask-backdrop { z-index: calc(var(--z-modal) + 10); }
  .ask-dlg { z-index: calc(var(--z-modal) + 11); min-width: 320px; max-width: 460px; }
  .ask-message { margin: 0; font-size: var(--font-base); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
