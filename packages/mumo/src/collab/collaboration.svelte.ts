// Collaboration: editing one document with other people, live.
//
// The CollabManager does the networking; this is the app's side of it — the
// session's status for the menubar, who else is here and what they have
// selected, hosting or joining a session, and asking who you are when you
// arrive from an invitation link.

import { CollabManager } from './collab.js'
import type { CollabStatus, CollabMode, AwarenessLike, PeerPatternSel, CollabIdentity } from './collab.js'
import { untrack } from 'svelte'
import { notify } from '../shell/ask.svelte.js'
import type { CollabCapability, EmbedConfig } from '../embed.js'
import type { Session } from '../session.svelte.js'

export interface CollaborationDeps {
  readonly collabServer: string
  readonly signalServer: string
  /** Which kinds of session this deployment allows. */
  readonly capability: CollabCapability
  readonly urlParams: URLSearchParams
  /** The page was opened from an invitation link. */
  readonly hasRoomUrl: boolean
}

/** How this page is set up for collaboration: from the embedding page's
 *  config, the build's environment and the page's URL. Read once, at start. */
export function readCollabConfig(embedConfig: EmbedConfig | undefined): CollaborationDeps {
  const env = (import.meta as unknown as { env: Record<string, string> }).env
  const capability = embedConfig?.collab?.capability ?? 'both'
  const urlParams = new URLSearchParams(location.search)
  return {
    collabServer: embedConfig?.collab?.serverUrl ?? env['VITE_COLLAB_SERVER'] ?? 'ws://localhost:1234',
    // No built-in signalling server: which third party learns who joins which
    // session is the deployment's or the user's decision, never a default.
    signalServer: embedConfig?.collab?.signalingUrl ?? env['VITE_SIGNAL_SERVER'] ?? '',
    capability,
    urlParams,
    hasRoomUrl: capability !== 'none' && !!urlParams.get('room'),
  }
}

export function createCollaboration(session: Session, app: CollaborationDeps) {
  const { ydoc } = session

  let collabStatus   = $state<CollabStatus>('off')
  let collabMode     = $state<CollabMode | null>(null)
  let collabRoomId   = $state<string | null>(null)
  let dialogOpen  = $state(false)
  let inviteDialogOpen  = $state(false)
  let _awareness     = $state<AwarenessLike | null>(null)
  let peerPatternSelections = $state<PeerPatternSel[]>([])

  // collab is created here — after editorRef (line ~129) and timelineRef — so the callbacks
  // that close over these refs are never in the temporal dead zone when they fire.
  const manager = new CollabManager(ydoc, {
    onStatus(status, mode) { collabStatus = status; collabMode = mode; collabRoomId = manager.roomId },
    onAwareness(aw)        { _awareness = aw },
    onPeerSelections(bars, patterns) {
      peerPatternSelections = patterns
      session.timeline?.setPeerBarSelections(bars)
    },
  }, { collabServer: app.collabServer, signalServer: app.signalServer })
  const embedUser = untrack(() => session.embedConfig?.user)
  // Params to pass to initFromUrl — held until identity is known when joining via link.
  const _initParams = app.capability !== 'none' ? (() => {
    const p = new URLSearchParams(app.urlParams)
    if (app.capability === 'webrtc') p.set('collab', 'webrtc')
    else if (app.capability === 'server') p.delete('collab')
    return p
  })() : null

  let joinIdentityDialogOpen = $state(false)

  if (embedUser) {
    manager.setUser(embedUser)
    if (_initParams) manager.initFromUrl(_initParams)
  } else if (app.hasRoomUrl) {
    // Restore identity saved by joinCollaboration before the page navigation.
    let restored = false
    try {
      const saved = sessionStorage.getItem('mumo:collab-identity')
      if (saved) {
        manager.setUser(JSON.parse(saved))
        sessionStorage.removeItem('mumo:collab-identity')
        restored = true
      }
    } catch {}
    if (restored) {
      if (_initParams) manager.initFromUrl(_initParams)
    } else {
      // No identity known — prompt before connecting.
      joinIdentityDialogOpen = true
    }
  } else {
    if (_initParams) manager.initFromUrl(_initParams)
  }

  function onJoinIdentity(identity: CollabIdentity) {
    joinIdentityDialogOpen = false
    manager.setUser(identity)
    if (_initParams) manager.initFromUrl(_initParams)
    // Editor mounted before identity was known, so the yCursorPlugin wasn't
    // included at creation time. Patch it in now that awareness exists.
    if (manager.awareness) session.editor?.setAwareness(manager.awareness)
  }

  function openDialog() { session.view.openMenu = null; dialogOpen = true }

  async function hostSession(mode: CollabMode, opts: { serverUrl: string; signalingUrl: string }, identity: CollabIdentity) {
    dialogOpen = false
    manager.setUser(identity)
    try {
      await manager.start(mode, opts)
      // Editor is mounted by now; add yCursorPlugin now that awareness is live.
      if (manager.awareness) session.editor?.setAwareness(manager.awareness)
    } catch (err) {
      void notify(String(err))
    }
  }

  function joinSession(roomId: string, mode: CollabMode, opts: { serverUrl: string; signalingUrl: string }, identity: CollabIdentity) {
    // Persist identity across the navigation so initFromUrl can restore it.
    sessionStorage.setItem('mumo:collab-identity', JSON.stringify(identity))
    // Navigate to the room URL instead of mutating in-place — this matches the URL-join
    // path where initYXmlFragment is never called and the provider exists at page load,
    // which is the only reliable way to get a clean sync and working awareness.
    const url = new URL(location.href)
    url.searchParams.set('room', roomId)
    if (mode === 'webrtc') {
      url.searchParams.set('collab', 'webrtc')
      url.searchParams.set('signal', opts.signalingUrl)
      url.searchParams.delete('server')
    } else {
      url.searchParams.delete('collab')
      url.searchParams.delete('signal')
      if (opts.serverUrl !== manager.defaultCollabServer)
        url.searchParams.set('server', opts.serverUrl)
      else
        url.searchParams.delete('server')
    }
    location.replace(url.toString())
  }

  return {
    get collabStatus() { return collabStatus },
    get collabMode() { return collabMode },
    get collabRoomId() { return collabRoomId },
    get dialogOpen() { return dialogOpen },
    set dialogOpen(value) { dialogOpen = value },
    get inviteDialogOpen() { return inviteDialogOpen },
    set inviteDialogOpen(value) { inviteDialogOpen = value },
    get _awareness() { return _awareness },
    get peerPatternSelections() { return peerPatternSelections },
    /** How this page is set up for collaboration. */
    config: app,
    manager,
    embedUser,
    get joinIdentityDialogOpen() { return joinIdentityDialogOpen },
    onJoinIdentity,
    openDialog,
    hostSession,
    joinSession,
  }
}
