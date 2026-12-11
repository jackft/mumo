// Artifacts: the documents and images a recording refers to (a worksheet,
// a slide, a photo), shown in the media pane beside the video.
//
// Here: the list of artifacts and which one is showing, adding and removing
// their files, and the annotations anchored to regions of them.

import type { ArtifactJSON, AnchorJSON } from '@mumo/core'
import { isDesktop } from '@mumo/media-player'
import { askConfirm } from '../shell/ask.svelte.js'
import type { Session } from '../session.svelte.js'

export type ArtifactAnchor = Extract<AnchorJSON, { type: 'artifact' }>

export function createArtifacts(session: Session) {
  const { store, pluginHost } = session

  let all = $state<ArtifactJSON[]>(store.allArtifacts())
  let activeId = $state<string | null>(null)
  let focusRequest = $state<{ annotationId: string; requestId: number } | null>(null)
  /** What the media pane shows: the videos, the artifacts, or both side by side. */
  let mediaPaneMode = $state<'media' | 'artifacts' | 'both'>('media')
  /** Bring the artifacts into view — leaving the videos beside them if they are. */
  function revealArtifacts(): void { if (mediaPaneMode === 'media') mediaPaneMode = 'artifacts' }
  const anchorRefs = $derived.by(() => session.annotations.flatMap(ann =>
    ann.anchors.flatMap(anchor => anchor.type === 'artifact'
      ? [{ annotationId: ann.id, anchor }]
      : [])))

  function artifactMime(name: string, reported: string): string {
    if (reported && reported !== 'application/octet-stream') return reported
    const ext = name.split('.').pop()?.toLowerCase()
    if (ext === 'pdf') return 'application/pdf'
    if (ext === 'png') return 'image/png'
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
    if (ext === 'webp') return 'image/webp'
    if (ext === 'gif') return 'image/gif'
    if (ext === 'html' || ext === 'htm') return 'text/html'
    return 'application/octet-stream'
  }

  async function addFile(): Promise<ArtifactJSON | null> {
    const result = await session.platform.openBinaryFile(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'html', 'htm'], 'Artifact files')
    if (!result) return null
    const data = result.path && isDesktop(session.platform)
      ? await session.platform.readFileAsBytes(result.path)
      : new Uint8Array(await result.file.arrayBuffer())
    const artifact = store.addArtifact(result.file.name, artifactMime(result.file.name, result.file.type))
    session.artifactRegistry.set(artifact.id, { filename: result.file.name, data })
    activeId = artifact.id
    revealArtifacts()
    return artifact
  }

  async function removeFile(id: string): Promise<void> {
    const artifact = store.getArtifact(id)
    if (!artifact || !await askConfirm(`Remove artifact “${artifact.name}” and its anchors?`, { confirmLabel: 'Remove', danger: true })) return
    // Retain bytes in memory so metadata/anchors can be restored with Undo.
    store.removeArtifact(id)
  }

  function createAnchor(annotationId: string, anchor: ArtifactAnchor): void {
    const existing = store.getAnnotation(annotationId)
    if (existing) { updateAnchor(annotationId, anchor); return }
    // A region drawn while a plugin is waiting for one goes to it, in the
    // same undo step as the region itself.
    store.transact(() => {
      if (session.suggestMode) {
        store.addSuggestion({ type: 'annotation:add', annotation: { id: annotationId, type: 'artifact-grounding', anchors: [anchor], features: {} } }, 'user:local')
      } else {
        store.addAnnotation('artifact-grounding', [anchor], {}, annotationId)
      }
      pluginHost.deliverPick({ kind: 'artifact', annotationId })
    })
  }

  function updateAnchor(annotationId: string, anchor: ArtifactAnchor): void {
    const annotation = store.getAnnotation(annotationId)
    if (!annotation) return
    let replaced = false
    const anchors = annotation.anchors.map(current => {
      if (!replaced && current.type === 'artifact' && current.artifactId === anchor.artifactId &&
          (current.pageIndex ?? 0) === (anchor.pageIndex ?? 0)) {
        replaced = true
        return anchor
      }
      return current
    })
    store.updateAnnotation(annotationId, { anchors: replaced ? anchors : [...anchors, anchor] })
  }

  function deleteAnchor(annotationId: string): void {
    const annotation = store.getAnnotation(annotationId)
    if (!annotation || !activeId) return
    const anchors = annotation.anchors.filter(anchor =>
      anchor.type !== 'artifact' || anchor.artifactId !== activeId)
    if (anchors.length === 0 && annotation.type === 'artifact-grounding' && Object.keys(annotation.features).length === 0) {
      store.removeAnnotation(annotationId)
    } else {
      store.updateAnnotation(annotationId, { anchors })
    }
  }

  store.on('artifacts:changed', () => {
    all = store.allArtifacts()
    if (activeId && !all.some(a => a.id === activeId)) activeId = all[0]?.id ?? null
  })
  store.on('reset', () => {
    all = store.allArtifacts()
    activeId = all[0]?.id ?? null
  })

  return {
    get all() { return all },
    set all(value) { all = value },
    get activeId() { return activeId },
    set activeId(value) { activeId = value },
    get focusRequest() { return focusRequest },
    set focusRequest(value) { focusRequest = value },
    get mediaPaneMode() { return mediaPaneMode },
    set mediaPaneMode(value) { mediaPaneMode = value },
    revealArtifacts,
    get anchorRefs() { return anchorRefs },
    addFile,
    removeFile,
    createAnchor,
    updateAnchor,
    deleteAnchor,
  }
}
