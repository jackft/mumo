<script lang="ts">
  import { getSession } from '../session.svelte.js'
  // What tier editing shows: the menu on a right-clicked lane label, and the
  // dialogs for tiers and participants.
  import { SvelteSet } from 'svelte/reactivity'
  import type { Node } from 'prosemirror-model'
  import { isTokenLtId, TOKEN_LT_II_ID } from '@mumo/core'
  import { redrawAllProsody } from '@mumo/editor'
  import ContextMenu from '../shell/ContextMenu.svelte'
  import EditTierDlg from '../dialogs/EditTierDlg.svelte'
  import AddTierDlg from '../dialogs/AddTierDlg.svelte'
  import AddParticipantDlg from '../dialogs/AddParticipantDlg.svelte'
  import EditUttTierDlg from '../dialogs/EditUttTierDlg.svelte'
  import ParticipantsDlg from '../dialogs/ParticipantsDlg.svelte'
  import UttTiersDlg from '../dialogs/UttTiersDlg.svelte'
  import AssignLingTypeDlg from '../dialogs/AssignLingTypeDlg.svelte'
  import LinkParticipantDlg from '../dialogs/LinkParticipantDlg.svelte'
  import AssignVocabDlg from '../dialogs/AssignVocabDlg.svelte'
  import SegmentTierDlg from '../dialogs/SegmentTierDlg.svelte'
  import type { createTierEditing } from './tierEditing.svelte.js'
  import type { createAudioAnalysis } from '../media/audioAnalysis.svelte.js'
  import { getControllers } from '../controllers.js'
  import { fileName, mediaKeyOf } from '../media/videoBoxes.svelte.js'

  const { tierEditing, audio, participantInUse }: {
    tierEditing: ReturnType<typeof createTierEditing>
    audio: ReturnType<typeof createAudioAnalysis>
    /** Labels of the participants that have utterances. */
    participantInUse: Set<string>
  } = $props()
  const session = getSession()
  const { store } = session
  const tiers = $derived(session.tiers)
  const participants = $derived(session.participants)
  const lingTypes = $derived(session.lingTypes)
  const vocabs = $derived(session.vocabs)
  const timelineData = $derived(session.timelineData)
  const mergedVadSegments = $derived(session.mergedVadSegments)
  const mediaSignals = $derived(session.mediaSignals)
  const { media, videoBoxes } = getControllers()
  /** The loaded videos a tier can be tied to (its boxes are then drawn only there). */
  const videos = $derived(media.players.filter(p => p.state?.kind === 'video').map(p => mediaKeyOf(p)).filter(Boolean))
  function tieTierToVideo(tierId: string, videoKey: string | undefined) {
    store.updateTier(tierId, { videoKey })
    tierEditing.closeCtxMenu()
  }
  /** The transcript as it is right now. */
  const liveDoc = () => session.editor?.liveDoc() ?? session.currentDoc
</script>

{#if tierEditing.ctxMenu.open}
  <ContextMenu x={tierEditing.ctxMenu.x} y={tierEditing.ctxMenu.y} onclose={tierEditing.closeCtxMenu}>
    {#if tierEditing.ctxIsAnnotationTier}
      <button onclick={tierEditing.ctxAddChildTier}>Add child tier…</button>
      <button onclick={tierEditing.ctxEditTier}>Edit tier…</button>
      <button onclick={tierEditing.ctxAssignLingType}>Assign linguistic type…</button>
      <button onclick={tierEditing.ctxAssignVocab}>Assign vocabulary…</button>
      {@const dependent = !!store.getTier(tierEditing.ctxMenu.tierId)?.parentTierId}
      {#if !dependent && !store.getTier(tierEditing.ctxMenu.tierId)?.participant}
        <button onclick={tierEditing.ctxLinkToParticipant}>Link to participant…</button>
      {/if}
      {#if store.resolveTierConstraint(tierEditing.ctxMenu.tierId) === 'symbolic_association'}
        <button onclick={tierEditing.ctxToggleInlineGloss}>
          {store.getTier(tierEditing.ctxMenu.tierId)?.inlineGloss ? '✓' : ''} Show inline in transcript
        </button>
      {/if}
      <!-- A tier can be tied to one video: its boxes are then drawn only there. -->
      {#if !dependent && (videos.length > 0 || store.getTier(tierEditing.ctxMenu.tierId)?.videoKey)}
        {@const tiedTo = store.getTier(tierEditing.ctxMenu.tierId)?.videoKey}
        <hr />
        <!-- Which tier a box drawn on the video goes on. -->
        <button onclick={() => { videoBoxes.targetTierId = tierEditing.ctxMenu.tierId; tierEditing.closeCtxMenu() }}>{videoBoxes.targetTierId === tierEditing.ctxMenu.tierId ? '✓' : ''} Draw new boxes on this tier</button>
        <span class="ctx-label">Video boxes in</span>
        <button onclick={() => tieTierToVideo(tierEditing.ctxMenu.tierId, undefined)}>{tiedTo ? '' : '✓'} Any video</button>
        {#each tiedTo && !videos.includes(tiedTo) ? [tiedTo, ...videos] : videos as videoKey (videoKey)}
          <button onclick={() => tieTierToVideo(tierEditing.ctxMenu.tierId, videoKey)}>{tiedTo === videoKey ? '✓' : ''} {fileName(videoKey)}</button>
        {/each}
        <hr />
      {/if}
      <!-- Segments come from the audio alone: for a tier that stands alone. -->
      {#if !dependent}
      <button onclick={tierEditing.ctxSegmentTier} disabled={mergedVadSegments.length === 0 && !mediaSignals.some(s => s.kind === 'waveform' && s.waveformBins)}>Segment tier…</button>
      {/if}
      <hr />
      <button class="danger" onclick={tierEditing.ctxDeleteTier}>Delete tier</button>
    {:else if tierEditing.ctxMenu.laneType === 'participant'}
      {@const _uttLane = timelineData.lanes.find(l => l.id === tierEditing.ctxMenu.laneId)}
      <span class="ctx-label">Tier: {_uttLane?.label ?? tierEditing.ctxMenu.laneId}</span>
      <button onclick={tierEditing.ctxEditUttTier}>Edit tier…</button>
      <button onclick={tierEditing.ctxAddParticipantSubTier}>Add child tier…</button>
      <button onclick={tierEditing.addTier}>New annotation tier…</button>
    {:else if tierEditing.ctxMenu.laneId.startsWith('tokens:') || tiers.some(t => t.id === tierEditing.ctxMenu.tierId && isTokenLtId(t.linguisticTypeId))}
      {@const _tokenTier = tiers.find(t => t.id === tierEditing.ctxMenu.tierId && isTokenLtId(t.linguisticTypeId))}
      {@const laneIsIncludedIn = _tokenTier?.linguisticTypeId === TOKEN_LT_II_ID}
      {@const laneIsTimeSub = !laneIsIncludedIn && timelineData.bars.some(b => b.laneId === tierEditing.ctxMenu.laneId && b.constraint === 'time_subdivision')}
      <span class="ctx-label">Token lane</span>
      {#if !laneIsTimeSub && !laneIsIncludedIn}
        <button onclick={tierEditing.ctxPromoteTokenTimes}>Promote to time subdivision</button>
      {/if}
      {#if laneIsTimeSub || laneIsIncludedIn}
        <button onclick={tierEditing.ctxDemoteTokenTimes}>Demote to symbolic subdivision</button>
      {/if}
      {#if !laneIsIncludedIn}
        <button onclick={() => tierEditing.ctxSetTokenTierIncludedIn(true)}>Promote to included in</button>
      {:else}
        <button onclick={() => tierEditing.ctxSetTokenTierIncludedIn(false)}>Demote to time subdivision</button>
      {/if}
      <button onclick={tierEditing.ctxAddWordSubTier}>Add child tier…</button>
    {:else}
      <span class="ctx-label">{tierEditing.ctxMenu.laneId.replace('tier:', 'Tier: ')}</span>
      <button onclick={tierEditing.addTier}>New annotation tier…</button>
    {/if}
  </ContextMenu>
{/if}

{#if tierEditing.editTierDlg.open}
  {@const _editTier = store.getTier(tierEditing.editTierDlg.tierId)}
  {#if _editTier}
    <EditTierDlg
      name={tierEditing.tierBaseName(_editTier)}
      participant={_editTier.participant ?? ''}
      {participants}
      validateName={(n, p) => tierEditing.tierNameError(n, p, tierEditing.editTierDlg.tierId)}
      onconfirm={tierEditing.confirmEditTier}
      onclose={() => tierEditing.editTierDlg = { ...tierEditing.editTierDlg, open: false }}
    />
  {/if}
{/if}

{#if tierEditing.addTierDlg.open}
  <AddTierDlg
    participant={tierEditing.addTierDlg.participant}
    parentLaneId={tierEditing.addTierDlg.parentLaneId}
    symbolicOnly={tierEditing.addTierSymbolicOnly}
    {lingTypes}
    {participants}
    validateName={tierEditing.tierNameError}
    onconfirm={tierEditing.confirmAddTier}
    onclose={() => tierEditing.addTierDlg = { ...tierEditing.addTierDlg, open: false }}
  />
{/if}

{#if tierEditing.addParticipantDlgOpen}
  <AddParticipantDlg
    onconfirm={tierEditing.confirmAddParticipant}
    onclose={() => tierEditing.addParticipantDlgOpen = false}
  />
{/if}

{#if tierEditing.editUttTierDlg.open}
  <EditUttTierDlg
    tierName={tierEditing.editUttTierDlg.tierName}
    participant={tierEditing.editUttTierDlg.participant}
    onconfirm={({ tierName, participant }) => tierEditing.confirmEditUttTier(tierName, participant)}
    onclose={() => tierEditing.editUttTierDlg = { ...tierEditing.editUttTierDlg, open: false }}
  />
{/if}

{#if tierEditing.participantsDlgOpen}
  <ParticipantsDlg
    {participants}
    {tiers}
    inUseLabels={participantInUse}
    audioChannels={audio.getAudioChannels()}
    onadd={tierEditing.handleParticipantAdd}
    onupdate={tierEditing.handleParticipantUpdate}
    onremove={tierEditing.handleParticipantRemove}
    onchannelchange={(id, channel) => { store.setParticipantChannel(id, channel); redrawAllProsody() }}
    oncopystructure={tierEditing.handleCopyStructure}
    onclose={() => tierEditing.participantsDlgOpen = false}
  />
{/if}

{#if tierEditing.uttTiersDlgOpen}
  <UttTiersDlg
    uttTiers={tierEditing.getUttTiersForDialog()}
    onupdate={tierEditing.handleUttTierUpdate}
    onclose={() => tierEditing.uttTiersDlgOpen = false}
  />
{/if}

{#if tierEditing.assignLingTypeDlg.open}
  <AssignLingTypeDlg
    tierId={tierEditing.assignLingTypeDlg.tierId}
    tierName={store.getTier(tierEditing.assignLingTypeDlg.tierId)?.name ?? ''}
    {lingTypes}
    onconfirm={tierEditing.confirmAssignLingType}
    onclose={() => tierEditing.assignLingTypeDlg = { ...tierEditing.assignLingTypeDlg, open: false }}
  />
{/if}

{#if tierEditing.linkParticipantDlg.open}
  {@const _linkTier = store.getTier(tierEditing.linkParticipantDlg.tierId)}
  {@const _linkParticipants = (() => {
    const seen = new SvelteSet<string>()
    ;liveDoc().forEach((n: Node) => {
      if (n.type.name === 'utterance' && n.attrs.participant) seen.add(n.attrs.participant as string)
    })
    return [...seen].sort()
  })()}
  <LinkParticipantDlg
    tierName={_linkTier?.name ?? ''}
    participants={_linkParticipants}
    onconfirm={tierEditing.confirmLinkParticipant}
    onclose={() => tierEditing.linkParticipantDlg = { ...tierEditing.linkParticipantDlg, open: false }}
  />
{/if}

{#if tierEditing.assignVocabDlg.open}
  <AssignVocabDlg
    tierId={tierEditing.assignVocabDlg.tierId}
    tierName={store.getTier(tierEditing.assignVocabDlg.tierId)?.name ?? ''}
    {vocabs}
    onconfirm={tierEditing.confirmAssignVocab}
    onclose={() => tierEditing.assignVocabDlg = { ...tierEditing.assignVocabDlg, open: false }}
  />
{/if}

{#if tierEditing.segmentTierDlg.open}
  <SegmentTierDlg
    tiers={tierEditing.segmentTierDlg.tiers}
    waveformChannels={tierEditing.segmentTierDlg.channels}
    mergedSegments={tierEditing.segmentTierDlg.mergedSegments}
    onconfirm={tierEditing.confirmSegmentTier}
    onclose={() => tierEditing.segmentTierDlg = { ...tierEditing.segmentTierDlg, open: false }}
  />
{/if}
