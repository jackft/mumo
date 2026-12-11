<script lang="ts">
  // The app's dialogs and right-click menus: everything that opens over the
  // main window. Each shows while its controller, or the view state, says it
  // is open.
  import ContextMenu from './ContextMenu.svelte'
  import PluginsDlg from '../dialogs/PluginsDlg.svelte'
  import EntityPopups from '../annotation/EntityPopups.svelte'
  import AskDlg from '../dialogs/AskDlg.svelte'
  import LingTypeManagerDlg from '../dialogs/LingTypeManagerDlg.svelte'
  import TrackMappingDlg from '../dialogs/TrackMappingDlg.svelte'
  import TrackVizDlg from '../dialogs/TrackVizDlg.svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import PatternSchemaDlg from '../dialogs/PatternSchemaDlg.svelte'
  import VocabManagerDlg from '../dialogs/VocabManagerDlg.svelte'
  import SymbolManagerDlg from '../dialogs/SymbolManagerDlg.svelte'
  import TranscriptLinkMenus from '../transcript/TranscriptLinkMenus.svelte'
  import CollabDlg from '../dialogs/CollabDlg.svelte'
  import InviteDlg from '../dialogs/InviteDlg.svelte'
  import JoinIdentityDlg from '../dialogs/JoinIdentityDlg.svelte'
  import PreferencesDlg from '../dialogs/PreferencesDlg.svelte'
  import type { Theme } from './theme.svelte.js'
  import { formatCombo, type KeyBindings } from './keybindings.js'
  import { saveAppPrefs, type AppPrefsPatch } from './appPrefs.js'
  import EditAnnPopover from '../dialogs/EditAnnPopover.svelte'
  import ApplyTemplateDlg from '../dialogs/ApplyTemplateDlg.svelte'
  import EafImportDlg from '../dialogs/EafImportDlg.svelte'
  import { untrack } from 'svelte'
  import { getSession } from '../session.svelte.js'
  import { getControllers } from '../controllers.js'

  const session = getSession()
  const { view, store, trackStore } = session
  const { closeEditorCtxMenu } = view
  const embedConfig = $derived(session.embedConfig)
  const { entityTools, barMenu, tierEditing, userPlugins, videoTracks, interchange, collaboration, appTheme, media, timelineEditing, warnings, transcriptLinks } = getControllers()

  const _collabAllowEmail = untrack(() => embedConfig?.collab?.allowEmail !== false)
</script>

{#if view.editorCtxMenu.open}
  <ContextMenu x={view.editorCtxMenu.x} y={view.editorCtxMenu.y} onclose={closeEditorCtxMenu} clamp={false}>
    {#if view.editorCtxMenu.linkEntity}
      {@const le = view.editorCtxMenu.linkEntity}
      <button onclick={() => { closeEditorCtxMenu(); entityTools.openEntityPickerAtPoint(le.clientX, le.clientY) }}>Link Entity… <span class="mb-kbd">{formatCombo(view.keyBindings.link_entity)}</span></button>
      <hr />
    {/if}
    <button onclick={closeEditorCtxMenu}>Close</button>
  </ContextMenu>
{/if}

<!-- Context menu -->

{#if barMenu.menu.open}
  <ContextMenu x={barMenu.menu.x} y={barMenu.menu.y} onclose={barMenu.close}>
    {#if barMenu.menu.uttParticipant !== null}
      {@const others = session.participants.filter(p => p.label !== barMenu.menu.uttParticipant)}
      {#if others.length > 0}
        {#each others as p (p.label)}
          <button onclick={() => barMenu.moveToParticipant(p.label)}>Move to {p.label}</button>
        {/each}
        <hr />
      {/if}
    {/if}
    {#if barMenu.menu.constraint === 'symbolic_subdivision'}
      <button onclick={barMenu.divideHere}>Divide here</button>
    {/if}
    {#if barMenu.menu.splitTime !== null}
      <button onclick={barMenu.splitAtPlayhead}>Split at playhead</button>
    {/if}
    {#if barMenu.menu.mergePrevious !== null}
      <button onclick={barMenu.mergeWithPrevious}>Merge with previous</button>
    {/if}
    {#if barMenu.menu.mergeNext !== null}
      <button onclick={barMenu.mergeWithNext}>Merge with next</button>
    {/if}
    {#if barMenu.menu.canMakeInstant}
      <button onclick={barMenu.makeInstant}>Make instant (zero duration)</button>
    {/if}
    {#if transcriptLinks.canLink(barMenu.menu.barId)}
      {@const barId = barMenu.menu.barId}
      {@const linked = transcriptLinks.isLinked(barId)}
      {@const hasSelection = transcriptLinks.selectedRange() !== null}
      <hr />
      <button
        disabled={!hasSelection}
        title={hasSelection ? 'Show this annotation above the text selected in the transcript' : 'Select text in the transcript first'}
        onclick={() => { barMenu.close(); transcriptLinks.linkToSelection(barId) }}
      >{linked ? 'Link to selected text too' : 'Link to selected text'}</button>
      {#if linked}
        <button onclick={() => { barMenu.close(); transcriptLinks.unlink(barId) }}>Unlink from transcript</button>
      {/if}
    {/if}
    {#if store.getAnnotation(barMenu.menu.barId)}
      <hr />
      <button onclick={barMenu.editEventArgs}>Event arguments…</button>
    {/if}
  </ContextMenu>
{/if}

{#if userPlugins.dialogOpen}
  <PluginsDlg
    statuses={userPlugins.statuses}
    missing={warnings.missingPluginIds}
    onadd={() => void userPlugins.addPlugin()}
    onreload={(key) => void userPlugins.reloadPlugin(key)}
    ontoggle={(key, enabled) => void userPlugins.manager.setEnabled(key, enabled)}
    onremove={(key) => void userPlugins.removePlugin(key)}
    onrevoketrust={(dir) => userPlugins.revokeDirTrust(dir)}
    onclose={() => { userPlugins.dialogOpen = false }}
  />
{/if}

<EntityPopups {entityTools} />

<AskDlg />

{#if view.lingTypeDlgOpen}
  <LingTypeManagerDlg
    {store}
    lingTypes={session.lingTypes}
    vocabs={session.vocabs}
    onconstraint={tierEditing.setLinguisticTypeConstraint}
    onclose={() => view.lingTypeDlgOpen = false}
  />
{/if}

{#if videoTracks.mappingDialogTrackSet}
  <TrackMappingDlg
    trackSet={videoTracks.mappingDialogTrackSet}
    participants={interchange.participantsFromDoc()}
    onconfirm={videoTracks.confirmTrackMapping}
    onclose={() => videoTracks.mappingDialogTrackSet = null}
  />
{/if}

{#if videoTracks.vizDialogOpen}
  <TrackVizDlg
    trackSets={trackStore.allTrackSets()}
    hiddenTrackIds={videoTracks.trackHiddenIds}
    vizOptions={videoTracks.trackVizOptions}
    trackParticipants={(() => {
      const m = new SvelteMap<string, string>()
      for (const t of session.tiers) {
        if (t.trackRef && t.participant) m.set(t.trackRef.trackId, t.participant)
      }
      return m
    })()}
    onsetvisible={videoTracks._setTrackVisible}
    onsetviz={videoTracks._setVizOptions}
    onclose={() => videoTracks.vizDialogOpen = false}
  />
{/if}

{#if view.patternSchemaDlgOpen}
  <PatternSchemaDlg
    {store}
    patternSchemas={session.patternSchemas}
    vocabs={session.vocabs}
    onClose={() => view.patternSchemaDlgOpen = false}
  />
{/if}

{#if view.vocabDlgOpen}
  <VocabManagerDlg
    {store}
    vocabs={session.vocabs}
    onclose={() => view.vocabDlgOpen = false}
  />
{/if}

<TranscriptLinkMenus />

{#if view.symbolDlgOpen}
  <SymbolManagerDlg
    defs={store.getSymbolDefs()}
    onconfirm={(defs) => { store.setSymbolDefs(defs); session.symbolDefs = defs; view.symbolDlgOpen = false }}
    onclose={() => view.symbolDlgOpen = false}
  />
{/if}

{#if collaboration.dialogOpen}
  <CollabDlg
    serverUrl={collaboration.config.collabServer}
    signalingUrl={collaboration.config.signalServer}
    capability={collaboration.config.capability}
    allowEmail={_collabAllowEmail}
    prefillName={collaboration.embedUser?.name ?? ''}
    prefillEmail={collaboration.embedUser?.email ?? ''}
    onhost={collaboration.hostSession}
    onjoin={collaboration.joinSession}
    onclose={() => collaboration.dialogOpen = false}
  />
{/if}

{#if collaboration.inviteDialogOpen && collaboration.collabRoomId}
  <InviteDlg
    roomId={collaboration.collabRoomId}
    inviteUrl={location.href}
    onclose={() => collaboration.inviteDialogOpen = false}
  />
{/if}

{#if collaboration.joinIdentityDialogOpen}
  <JoinIdentityDlg
    allowEmail={_collabAllowEmail}
    onjoin={collaboration.onJoinIdentity}
  />
{/if}

{#if view.preferencesDlgOpen}
  <PreferencesDlg
    transcriptFont={session.transcriptFont}
    userName={view.myAuthorId}
    preservePitch={view.mediaPreservePitch}
    theme={appTheme.choice}
    keyBindings={view.keyBindings}
    onconfirm={(prefs: { transcriptFont: string; userName: string; preservePitch: boolean; theme: Theme; keyBindings: KeyBindings }) => {
      session.setTranscriptFont(prefs.transcriptFont)
      const patch: AppPrefsPatch = {}
      if (prefs.userName !== undefined) {
        const name = prefs.userName.trim() || 'Anonymous'
        localStorage.setItem('mumolia:userName', name)
        view.myAuthorId = name
        patch.userName = name
      }
      if (prefs.preservePitch !== view.mediaPreservePitch) {
        view.mediaPreservePitch = prefs.preservePitch
        localStorage.setItem('mumolia:preservePitch', String(prefs.preservePitch))
        media.multiPlayer.setPreservePitch(prefs.preservePitch)
        patch.preservePitch = prefs.preservePitch
      }
      if (prefs.theme !== appTheme.choice) {
        appTheme.choice = prefs.theme
        localStorage.setItem('mumolia:theme', prefs.theme)
      }
      if (prefs.keyBindings) {
        view.keyBindings = prefs.keyBindings
        patch.keyBindings = prefs.keyBindings
      }
      if (Object.keys(patch).length) void saveAppPrefs(session.desktop, patch)
      view.preferencesDlgOpen = false
    }}
    onclose={() => view.preferencesDlgOpen = false}
  />
{/if}

{#if timelineEditing.editAnnPopover.open}
  <EditAnnPopover
    x={timelineEditing.editAnnPopover.x}
    y={timelineEditing.editAnnPopover.y}
    currentValue={timelineEditing.editAnnPopover.value}
    vocabId={timelineEditing.editAnnPopover.vocabId}
    vocabs={session.vocabs}
    oncommit={timelineEditing.commitEditAnn}
    onclose={timelineEditing.closeEditAnn}
  />
{/if}

{#if interchange.applyTemplateDlgOpen && interchange.applyTemplateDlgData}
  <ApplyTemplateDlg
    conflicts={interchange.applyTemplateDlgData.conflicts}
    preview={interchange.applyTemplateDlgData.preview}
    onconfirm={() => interchange.applyTemplateDlgData!.applyFn(store)}
    onclose={() => { interchange.applyTemplateDlgOpen = false }}
  />
{/if}

{#if interchange.eafImportDlg.open && interchange.eafImportDlg.eaf}
  <EafImportDlg
    eaf={interchange.eafImportDlg.eaf}
    projectConfig={store.getTokenizerConfig()}
    onconfirm={interchange.commitEafImport}
    onclose={() => interchange.eafImportDlg = { ...interchange.eafImportDlg, open: false }}
  />
{/if}
