<script lang="ts">
  import { createImageAnnotator, ShapeType } from '@annotorious/annotorious'
  import type { ImageAnnotation, ImageAnnotator } from '@annotorious/annotorious'
  // Never imported before — without it, .a9s-annotationlayer has no
  // `position: absolute; inset: 0`, so the SVG overlay lays out as a
  // normal block BELOW the image/canvas instead of on top of it. Existing
  // shapes were rendering nowhere near the image they actually anchor to.
  import '@annotorious/annotorious/annotorious.css'
  import { onDestroy } from 'svelte'
  import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
  import type {
    AnchorJSON, ArtifactGeometryJSON, ArtifactJSON, ArtifactRectangleJSON,
  } from '@mumo/core'
  import {
    canonicalHtmlText, htmlArtifactSrcdoc,
    htmlRangeFromOffsets, htmlRangeOffsets, normalizedHtmlRegions,
  } from './artifact-html.js'

  type ArtifactAnchor = Extract<AnchorJSON, { type: 'artifact' }>
  type AnchoredAnnotation = { annotationId: string; anchor: ArtifactAnchor }

  let {
    artifacts,
    anchors,
    activeId = $bindable(null),
    getBytes,
    onadd,
    onremove,
    oncreate,
    onupdate,
    ondelete,
    grounding = null,
    focusRequest = null,
    onselectannotation,
    entityLinks = {},
    onlinkentity,
    onunlinkentity,
  }: {
    artifacts: ArtifactJSON[]
    anchors: AnchoredAnnotation[]
    activeId?: string | null
    getBytes(id: string): Uint8Array | undefined
    onadd(): void
    onremove(id: string): void
    oncreate(annotationId: string, anchor: ArtifactAnchor): void
    onupdate(annotationId: string, anchor: ArtifactAnchor): void
    ondelete(annotationId: string): void
    grounding?: { prompt: string } | null
    focusRequest?: { annotationId: string; requestId: number } | null
    /** Clicking an EXISTING annotation (region, PDF text highlight, or HTML
     *  text highlight) — only wired up as pointer-interactive while
     *  `grounding` is armed, so an evidence-fill can reuse an
     *  already-anchored annotation instead of always creating a new one. */
    onselectannotation?: (annotationId: string) => void
    /** Entities each annotation refers to ("this region IS button-7") —
     *  the same `mentions` link transcript text uses. */
    entityLinks?: Record<string, Array<{ id: string; name: string }>>
    /** Open the entity picker for an annotation, anchored at a screen point. */
    onlinkentity?: (annotationId: string, clientX: number, clientY: number) => void
    onunlinkentity?: (annotationId: string, entityId: string) => void
  } = $props()

  let surface: HTMLDivElement
  let annotator: ImageAnnotator | null = null
  let textLayer: HTMLDivElement | null = null
  let htmlFrame: HTMLIFrameElement | null = null
  let objectUrl: string | null = null
  let closePdf: (() => void) | null = null
  let closeHtmlReflow: (() => void) | null = null
  let renderGeneration = 0
  let pageIndex = $state(0)
  let pageCount = $state(0)
  let mode = $state<'text' | 'region'>('region')
  let tool = $state<'rectangle' | 'polygon'>('rectangle')
  let error = $state('')
  let pendingText = $state<ArtifactAnchor | null>(null)
  /** Where to anchor the "Anchor selection" popup for a NEW, not-yet-armed
   *  selection — the selection's own bounding rect in PAGE (viewport)
   *  coordinates, mirroring App.svelte's entity-link popup idiom. Only used
   *  when `grounding` is null: while a relation-fill IS armed, a new
   *  selection commits immediately (same "arm it, then just select" idiom
   *  as the transcript), no confirmation needed. */
  let selectionPopup = $state<{ x: number; y: number; placement: 'above' | 'below' } | null>(null)

  /** Menu items show the annotation's own quoted text — the excerpt IS the
   *  identity when highlights overlap ("The default entry code is…" vs
   *  "7423"); no kind prefix. */
  function excerptLabel(exact: string): string {
    return `"${exact.length > 40 ? `${exact.slice(0, 39)}…` : exact}"`
  }

  function annotationItemLabel(annotationId: string): string {
    const ref = anchors.find(candidate => candidate.annotationId === annotationId)
    if (ref?.anchor.selector?.type === 'text') return excerptLabel(ref.anchor.selector.exact)
    if (ref?.anchor.selector?.type === 'region') {
      // Regions have no text to show — number them (and the menu flashes
      // the shape on item hover, see flashRegion).
      const ordinal = currentRegionRefs().findIndex(candidate => candidate.annotationId === annotationId)
      return ordinal === -1 ? 'region' : `region ${ordinal + 1}`
    }
    return 'annotation'
  }

  function clearPendingText(): void {
    pendingText = null
    selectionPopup = null
  }

  function popupPlacement(anchorLeft: number, anchorTop: number, anchorBottom: number): { x: number; y: number; placement: 'above' | 'below' } {
    const popupHeightEstimate = 40
    const placement: 'above' | 'below' = anchorTop - popupHeightEstimate - 8 > 0 ? 'above' : 'below'
    return {
      x: Math.min(Math.max(anchorLeft, 90), window.innerWidth - 90),
      y: placement === 'above' ? anchorTop - 6 : anchorBottom + 6,
      placement,
    }
  }

  function setPendingText(anchor: ArtifactAnchor, anchorLeft: number, anchorTop: number, anchorBottom: number): void {
    pendingText = anchor
    selectionPopup = popupPlacement(anchorLeft, anchorTop, anchorBottom)
  }

  /** A NEW text selection: while grounding is armed, commit it straight
   *  away (no popup); otherwise fall back to the confirm popup. */
  function finalizeTextSelection(anchor: ArtifactAnchor, anchorLeft: number, anchorTop: number, anchorBottom: number): void {
    if (grounding) {
      pendingText = anchor
      commitTextSelection()
    } else {
      setPendingText(anchor, anchorLeft, anchorTop, anchorBottom)
    }
  }

  let renderedWidth = 0
  let renderedHeight = 0

  const activeArtifact = $derived(artifacts.find(a => a.id === activeId) ?? null)
  const isPdf = $derived(activeArtifact?.mimeType === 'application/pdf')
  const isHtml = $derived(activeArtifact?.mimeType === 'text/html')

  function cleanupSurface(): void {
    highlightHoverMenu = null
    cancelHoverClose()
    renderGeneration++
    annotator?.destroy()
    annotator = null
    textLayer = null
    htmlFrame = null
    closePdf?.()
    closePdf = null
    closeHtmlReflow?.()
    closeHtmlReflow = null
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = null
    // eslint-disable-next-line svelte/no-dom-manipulating -- PDF.js/Annotorious own this imperative surface.
    if (surface) surface.replaceChildren()
  }

  function bounds(points: number[][]) {
    const xs = points.map(p => p[0] ?? 0)
    const ys = points.map(p => p[1] ?? 0)
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
  }

  function toImageAnnotation(ref: AnchoredAnnotation, width: number, height: number): ImageAnnotation | null {
    if (ref.anchor.selector?.type !== 'region') return null
    const geometry = ref.anchor.selector.geometry
    const selector = geometry.type === 'rectangle'
      ? {
          type: ShapeType.RECTANGLE,
          geometry: {
            x: geometry.x * width, y: geometry.y * height,
            w: geometry.width * width, h: geometry.height * height,
            bounds: {
              minX: geometry.x * width, minY: geometry.y * height,
              maxX: (geometry.x + geometry.width) * width,
              maxY: (geometry.y + geometry.height) * height,
            },
          },
        }
      : (() => {
          const points = geometry.points.map(([x, y]) => [x * width, y * height])
          return { type: ShapeType.POLYGON, geometry: { points, bounds: bounds(points) } }
        })()
    return {
      id: ref.annotationId,
      bodies: [],
      target: { annotation: ref.annotationId, selector },
    } as ImageAnnotation
  }

  function fromImageAnnotation(annotation: ImageAnnotation, width: number, height: number): ArtifactGeometryJSON | null {
    const shape = annotation.target.selector
    if (shape.type === ShapeType.RECTANGLE) {
      const g = shape.geometry as typeof shape.geometry & { x: number; y: number; w: number; h: number }
      return { type: 'rectangle', x: g.x / width, y: g.y / height, width: g.w / width, height: g.h / height }
    }
    if (shape.type === ShapeType.POLYGON) {
      const g = shape.geometry as typeof shape.geometry & { points: number[][] }
      return { type: 'polygon', points: g.points.map(p => [(p[0] ?? 0) / width, (p[1] ?? 0) / height]) }
    }
    return null
  }

  function currentRegionRefs(): AnchoredAnnotation[] {
    if (!activeId) return []
    return anchors.filter(ref =>
      ref.anchor.artifactId === activeId &&
      (ref.anchor.pageIndex ?? 0) === pageIndex &&
      ref.anchor.selector?.type === 'region')
  }

  function addTextHighlights(container: HTMLElement): void {
    container.querySelector('.artifact-text-highlights')?.remove()
    if (!activeId) return
    const layer = document.createElement('div')
    layer.className = 'artifact-text-highlights'
    for (const ref of anchors) {
      if (ref.anchor.artifactId !== activeId || ref.anchor.pageIndex !== pageIndex || ref.anchor.selector?.type !== 'text') continue
      for (const rect of ref.anchor.selector.regions) {
        const el = document.createElement('div')
        el.className = 'artifact-text-highlight'
        el.title = ref.anchor.selector.exact
        el.dataset['annotationId'] = ref.annotationId
        Object.assign(el.style, {
          left: `${rect.x * 100}%`, top: `${rect.y * 100}%`,
          width: `${rect.width * 100}%`, height: `${rect.height * 100}%`,
        })
        layer.appendChild(el)
      }
    }
    container.appendChild(layer)
  }

  /** Highlights are ALWAYS pointer-events: none — raising them above the
   *  text while a relation-fill is armed would block starting a new
   *  drag-selection on highlighted text (and in the sandboxed-iframe days
   *  could even crash the renderer). Instead, hovering is hit-tested here
   *  against the highlight rects, and ALL hits (overlapping highlights
   *  included) feed the hover menu below — the transcript's slot-fill
   *  hover-menu idiom. Rects and the mouse event share a coordinate space:
   *  both in-page for PDFs, both iframe-viewport for HTML (the caller
   *  converts the menu anchor). */
  interface HighlightHit {
    annotationId: string
    rect: { left: number; top: number; width: number; bottom: number }
  }

  function highlightHitsAt(container: ParentNode, selector: string, x: number, y: number): HighlightHit[] {
    const hits: HighlightHit[] = []
    for (const el of container.querySelectorAll<HTMLElement>(selector)) {
      const annotationId = el.dataset['annotationId']
      if (!annotationId) continue
      const rect = el.getBoundingClientRect()
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) hits.push({ annotationId, rect })
    }
    return hits
  }

  function pointInPolygon(x: number, y: number, points: number[][]): boolean {
    let inside = false
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const xi = points[i]![0] ?? 0, yi = points[i]![1] ?? 0
      const xj = points[j]![0] ?? 0, yj = points[j]![1] ?? 0
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
    return inside
  }

  /** Region hits computed from OUR normalized anchor geometries, not from
   *  Annotorious's DOM — the SVG only hit-tests the topmost shape, which is
   *  exactly what makes an overlapped region unreachable by click. */
  function regionHitsAt(clientX: number, clientY: number): HighlightHit[] {
    const target = annotator?.element.querySelector('img, canvas')
    const host = target?.getBoundingClientRect()
    if (!host || !host.width || !host.height) return []
    const nx = (clientX - host.left) / host.width
    const ny = (clientY - host.top) / host.height
    const hits: HighlightHit[] = []
    for (const ref of currentRegionRefs()) {
      const selector = ref.anchor.selector
      if (selector?.type !== 'region') continue
      const geometry = selector.geometry
      let inside = false
      let bx = 0, by = 0, bw = 0, bh = 0
      if (geometry.type === 'rectangle') {
        inside = nx >= geometry.x && nx <= geometry.x + geometry.width && ny >= geometry.y && ny <= geometry.y + geometry.height
        bx = geometry.x; by = geometry.y; bw = geometry.width; bh = geometry.height
      } else {
        inside = pointInPolygon(nx, ny, geometry.points)
        const xs = geometry.points.map(point => point[0] ?? 0)
        const ys = geometry.points.map(point => point[1] ?? 0)
        bx = Math.min(...xs); by = Math.min(...ys)
        bw = Math.max(...xs) - bx; bh = Math.max(...ys) - by
      }
      if (!inside) continue
      hits.push({
        annotationId: ref.annotationId,
        rect: {
          left: host.left + bx * host.width, top: host.top + by * host.height,
          width: bw * host.width, bottom: host.top + (by + bh) * host.height,
        },
      })
    }
    return hits
  }

  /** Hover menu over existing highlights while a relation-fill is armed —
   *  appears on hover (no click needed) and lists EVERY annotation under
   *  the cursor, so overlapping highlights are all reachable. Mirrors the
   *  transcript's slot-fill hover menu, including the grace period that
   *  lets the cursor travel from the highlight onto the menu. */
  let highlightHoverMenu = $state<{ x: number; y: number; placement: 'above' | 'below'; anchorKey: string; items: Array<{ annotationId: string; label: string }> } | null>(null)
  let hoverCloseTimer: ReturnType<typeof setTimeout> | null = null

  function cancelHoverClose(): void {
    if (hoverCloseTimer !== null) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null }
  }

  function scheduleHoverClose(): void {
    cancelHoverClose()
    hoverCloseTimer = setTimeout(() => { highlightHoverMenu = null }, 250)
  }

  function updateHighlightHoverMenu(hits: HighlightHit[], offsetX: number, offsetY: number): void {
    if (hits.length === 0) { scheduleHoverClose(); return }
    cancelHoverClose()
    const items: Array<{ annotationId: string; label: string }> = []
    const seen = new Set<string>()
    for (const hit of hits) {
      if (seen.has(hit.annotationId)) continue
      seen.add(hit.annotationId)
      items.push({ annotationId: hit.annotationId, label: annotationItemLabel(hit.annotationId) })
    }
    const anchorKey = items.map(item => item.annotationId).join(',')
    if (highlightHoverMenu?.anchorKey === anchorKey) return
    const rect = hits[0]!.rect
    highlightHoverMenu = {
      ...popupPlacement(offsetX + rect.left + rect.width / 2, offsetY + rect.top, offsetY + rect.bottom),
      anchorKey,
      items,
    }
  }

  /** One hover handler for the whole annotator surface (images AND PDF
   *  pages): text-highlight hits and region hits together, so a single
   *  menu lists everything under the cursor and two listeners never fight
   *  over the close timer. */
  function handleSurfaceHover(event: MouseEvent): void {
    if (!annotator) return
    updateHighlightHoverMenu([
      ...highlightHitsAt(annotator.element, '.artifact-text-highlight', event.clientX, event.clientY),
      ...regionHitsAt(event.clientX, event.clientY),
    ], 0, 0)
  }

  function handleHtmlHighlightHover(event: MouseEvent): void {
    const frameDocument = htmlDocument()
    if (!frameDocument || !htmlFrame) return
    const frameRect = htmlFrame.getBoundingClientRect()
    updateHighlightHoverMenu(
      highlightHitsAt(frameDocument, '[data-mumo-artifact-overlay] > div', event.clientX, event.clientY),
      frameRect.left, frameRect.top,
    )
  }

  /** Un-armed hover menu: delete the annotation outright. No confirm — the
   *  document-wide undo already covers "oops" (same policy as deleteCell).
   *  Citing relations are cleaned up by the store's annotation removal. */
  function deleteHoverItem(annotationId: string): void {
    highlightHoverMenu = null
    cancelHoverClose()
    unflashRegion()
    ondelete(annotationId)
  }

  function pickHoverItem(annotationId: string): void {
    highlightHoverMenu = null
    cancelHoverClose()
    annotator?.setSelected()
    onselectannotation?.(annotationId)
  }

  /** Hovering a menu item highlights the matching region shape, so
   *  "region 1" vs "region 2" is disambiguated visually on the canvas. */
  function flashRegion(annotationId: string): void {
    if (annotator && currentRegionRefs().some(ref => ref.annotationId === annotationId)) annotator.setSelected(annotationId)
  }

  function unflashRegion(): void {
    annotator?.setSelected()
  }

  function htmlDocument(): Document | null {
    return htmlFrame?.contentDocument ?? null
  }

  function htmlRoot(): HTMLElement | null {
    return htmlDocument()?.body ?? null
  }

  function clearHtmlHighlights(document: Document): HTMLElement {
    document.querySelector('[data-mumo-artifact-overlay]')?.remove()
    const layer = document.createElement('div')
    layer.dataset['mumoArtifactOverlay'] = 'true'
    Object.assign(layer.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '2147483647' })
    document.body.appendChild(layer)
    return layer
  }

  function syncHtmlHighlights(focusAnnotationId?: string): void {
    const document = htmlDocument()
    const root = htmlRoot()
    if (!document || !root || !activeId) return
    const layer = clearHtmlHighlights(document)
    const width = Math.max(1, document.documentElement.scrollWidth, document.documentElement.clientWidth)
    const height = Math.max(1, document.documentElement.scrollHeight, document.documentElement.clientHeight)
    let focusElement: HTMLElement | null = null
    for (const ref of anchors) {
      if (ref.anchor.artifactId !== activeId || ref.anchor.pageIndex !== undefined || ref.anchor.selector?.type !== 'text') continue
      const selector = ref.anchor.selector
      const range = htmlRangeFromOffsets(root, selector.start, selector.end, selector.exact)
      const regions = range ? normalizedHtmlRegions(range, document) : selector.regions
      for (const rect of regions) {
        const el = document.createElement('div')
        el.title = selector.exact
        el.dataset['annotationId'] = ref.annotationId
        Object.assign(el.style, {
          position: 'absolute', left: `${rect.x * width}px`, top: `${rect.y * height}px`,
          width: `${rect.width * width}px`, height: `${rect.height * height}px`,
          background: ref.annotationId === focusAnnotationId ? 'rgba(255, 176, 0, .48)' : 'rgba(255, 208, 0, .32)',
          outline: `1px solid ${ref.annotationId === focusAnnotationId ? '#ffb000' : 'rgba(255, 208, 0, .75)'}`,
        })
        layer.appendChild(el)
        if (ref.annotationId === focusAnnotationId && !focusElement) focusElement = el
      }
    }
    focusElement?.scrollIntoView({ block: 'center', inline: 'center' })
  }

  /** Text anchors are canonical character offsets; their rectangles are only
   * a rendering cache. Rebuild the rectangles whenever the iframe reflows so
   * highlights continue to follow wrapped text at narrow widths. */
  function watchHtmlReflow(frame: HTMLIFrameElement): void {
    const frameDocument = frame.contentDocument
    const frameWindow = frame.contentWindow
    if (!frameDocument || !frameWindow) return
    let animationFrame = 0
    const refresh = (): void => {
      cancelAnimationFrame(animationFrame)
      animationFrame = requestAnimationFrame(() => syncHtmlHighlights(focusRequest?.annotationId))
    }
    const hostObserver = new ResizeObserver(refresh)
    hostObserver.observe(frame)
    const documentObserver = new ResizeObserver(refresh)
    documentObserver.observe(frameDocument.documentElement)
    documentObserver.observe(frameDocument.body)
    frameWindow.addEventListener('resize', refresh)
    void frameDocument.fonts?.ready.then(refresh)
    closeHtmlReflow = () => {
      cancelAnimationFrame(animationFrame)
      hostObserver.disconnect()
      documentObserver.disconnect()
      frameWindow.removeEventListener('resize', refresh)
    }
  }

  function installAnnotator(target: HTMLImageElement | HTMLCanvasElement, width: number, height: number): void {
    renderedWidth = width
    renderedHeight = height
    annotator = createImageAnnotator(target, { drawingEnabled: mode === 'region', drawingMode: 'drag', theme: 'dark' })
    annotator.setDrawingTool(tool)
    annotator.setAnnotations(currentRegionRefs().flatMap(ref => {
      const annotation = toImageAnnotation(ref, width, height)
      return annotation ? [annotation] : []
    }))
    const makeAnchor = (annotation: ImageAnnotation): ArtifactAnchor | null => {
      if (!activeId) return null
      const geometry = fromImageAnnotation(annotation, width, height)
      return geometry ? {
        type: 'artifact', artifactId: activeId,
        ...(isPdf ? { pageIndex } : {}),
        selector: { type: 'region', geometry },
      } : null
    }
    annotator.on('createAnnotation', annotation => {
      const anchor = makeAnchor(annotation)
      if (anchor) oncreate(annotation.id, anchor)
    })
    annotator.on('updateAnnotation', annotation => {
      const anchor = makeAnchor(annotation)
      if (anchor) onupdate(annotation.id, anchor)
    })
    annotator.on('deleteAnnotation', annotation => ondelete(annotation.id))
    // Existing-annotation selection goes through the hover menu (see
    // handleSurfaceHover), which hit-tests OUR anchor geometries directly —
    // Annotorious's own click selection only ever reaches the topmost
    // shape, which made overlapped regions unreachable.
    // Capture phase: Annotorious's own SVG handlers stop mousemove
    // propagation over shapes — exactly where hover matters most.
    annotator.element.addEventListener('mousemove', handleSurfaceHover, true)
    annotator.element.addEventListener('mouseleave', scheduleHoverClose)
    applyMode()
  }

  function syncAnnotations(): void {
    if (!annotator || !renderedWidth || !renderedHeight) return
    annotator.setAnnotations(currentRegionRefs().flatMap(ref => {
      const annotation = toImageAnnotation(ref, renderedWidth, renderedHeight)
      return annotation ? [annotation] : []
    }))
    if (isPdf) addTextHighlights(annotator.element)
  }

  function applyMode(): void {
    annotator?.setDrawingEnabled(mode === 'region')
    if (annotator) annotator.setDrawingTool(tool)
    if (textLayer) textLayer.style.pointerEvents = mode === 'text' ? 'auto' : 'none'
    if (htmlFrame) htmlFrame.style.pointerEvents = mode === 'text' ? 'auto' : 'none'
    clearPendingText()
    window.getSelection()?.removeAllRanges()
  }

  function captureTextSelection(): void {
    if (isHtml) { captureHtmlTextSelection(); return }
    if (mode !== 'text' || !textLayer || !activeId) return
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) { clearPendingText(); return }
    const range = selection.getRangeAt(0)
    if (!textLayer.contains(range.commonAncestorContainer)) { clearPendingText(); return }
    const before = range.cloneRange()
    before.selectNodeContents(textLayer)
    before.setEnd(range.startContainer, range.startOffset)
    const exact = selection.toString()
    const start = before.toString().length
    const hostRect = annotator?.element.getBoundingClientRect()
    if (!exact || !hostRect?.width || !hostRect.height) { clearPendingText(); return }
    const regions: ArtifactRectangleJSON[] = Array.from(range.getClientRects()).map(rect => ({
      x: (rect.left - hostRect.left) / hostRect.width,
      y: (rect.top - hostRect.top) / hostRect.height,
      width: rect.width / hostRect.width,
      height: rect.height / hostRect.height,
    })).filter(rect => rect.width > 0 && rect.height > 0)
    const selRect = range.getBoundingClientRect()
    finalizeTextSelection(
      { type: 'artifact', artifactId: activeId, pageIndex, selector: { type: 'text', exact, start, end: start + exact.length, regions } },
      selRect.left + selRect.width / 2, selRect.top, selRect.bottom,
    )
  }

  function captureHtmlTextSelection(): void {
    if (mode !== 'text' || !activeId) return
    const document = htmlDocument()
    const root = htmlRoot()
    const selection = htmlFrame?.contentWindow?.getSelection()
    if (!document || !root || !selection || selection.rangeCount === 0 || selection.isCollapsed) { clearPendingText(); return }
    const range = selection.getRangeAt(0)
    if (!root.contains(range.commonAncestorContainer)) { clearPendingText(); return }
    const offsets = htmlRangeOffsets(root, range)
    if (!offsets?.exact || canonicalHtmlText(root).slice(offsets.start, offsets.end) !== offsets.exact) { clearPendingText(); return }
    // The selection's rect is in the IFRAME's own viewport — add the
    // iframe's own page-relative offset to anchor the popup correctly in
    // the parent document.
    const selRect = range.getBoundingClientRect()
    const frameRect = htmlFrame!.getBoundingClientRect()
    finalizeTextSelection(
      { type: 'artifact', artifactId: activeId, selector: { type: 'text', ...offsets, regions: normalizedHtmlRegions(range, document) } },
      frameRect.left + selRect.left + selRect.width / 2, frameRect.top + selRect.top, frameRect.top + selRect.bottom,
    )
  }

  function commitTextSelection(): void {
    if (!pendingText) return
    oncreate(crypto.randomUUID(), pendingText)
    clearPendingText()
    if (isHtml) htmlFrame?.contentWindow?.getSelection()?.removeAllRanges()
    else window.getSelection()?.removeAllRanges()
  }

  async function renderArtifact(artifact: ArtifactJSON, requestedPage: number): Promise<void> {
    cleanupSurface()
    const generation = renderGeneration
    error = ''
    clearPendingText()
    const bytes = artifact.source.type === 'embedded' ? getBytes(artifact.id) : undefined
    if (artifact.source.type === 'embedded' && !bytes) { error = 'Artifact data is unavailable.'; return }

    if (artifact.mimeType === 'application/pdf') {
      const pdfjs = await import('pdfjs-dist')
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
      const task = pdfjs.getDocument(bytes
        ? { data: bytes.slice() }
        : { url: artifact.source.type === 'linked' ? artifact.source.uri : '' })
      closePdf = () => { void task.destroy() }
      const pdf = await task.promise
      if (generation !== renderGeneration) { closePdf = null; await task.destroy(); return }
      pageCount = pdf.numPages
      pageIndex = Math.max(0, Math.min(requestedPage, pageCount - 1))
      const page = await pdf.getPage(pageIndex + 1)
      const viewport = page.getViewport({ scale: 1.25 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      // eslint-disable-next-line svelte/no-dom-manipulating -- PDF.js requires a caller-owned canvas.
      surface.appendChild(canvas)
      await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise
      if (generation !== renderGeneration) { closePdf = null; await task.destroy(); return }
      installAnnotator(canvas, viewport.width, viewport.height)
      textLayer = document.createElement('div')
      textLayer.className = 'textLayer artifact-pdf-text'
      // PDF.js normally inherits these from its full viewer stylesheet. Keep
      // this viewer self-contained while preserving exact text positioning.
      textLayer.style.setProperty('--total-scale-factor', String(viewport.scale))
      textLayer.style.setProperty('--scale-round-x', '1px')
      textLayer.style.setProperty('--scale-round-y', '1px')
      annotator!.element.appendChild(textLayer)
      const layer = new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: textLayer, viewport })
      await layer.render()
      textLayer.addEventListener('mouseup', captureTextSelection)
      addTextHighlights(annotator!.element)
      applyMode()
      return
    }

    if (artifact.mimeType === 'text/html') {
      if (!bytes) { error = 'Embedded HTML data is unavailable.'; return }
      pageCount = 0
      mode = 'text'
      const frame = document.createElement('iframe')
      frame.title = artifact.name
      frame.className = 'artifact-html-frame'
      // No `sandbox` attribute — `sandbox="allow-same-origin"` makes
      // Chromium crash the renderer on drag-selection inside the frame
      // (the core text-anchoring gesture). htmlArtifactSrcdoc sanitizes
      // active content out instead; see artifact-html.ts.
      frame.referrerPolicy = 'no-referrer'
      frame.srcdoc = htmlArtifactSrcdoc(new TextDecoder().decode(bytes))
      await new Promise<void>((resolve, reject) => {
        frame.addEventListener('load', () => resolve(), { once: true })
        frame.addEventListener('error', () => reject(new Error('Could not render the HTML artifact.')), { once: true })
        // The frame is built by hand (its load must be awaited) in a surface
        // Svelte renders no children into.
        // eslint-disable-next-line svelte/no-dom-manipulating
        surface.appendChild(frame)
      })
      if (generation !== renderGeneration) return
      htmlFrame = frame
      const frameDocument = frame.contentDocument
      frameDocument?.addEventListener('click', (event: MouseEvent) => event.preventDefault())
      frameDocument?.addEventListener('submit', (event: SubmitEvent) => event.preventDefault())
      frameDocument?.addEventListener('mouseup', captureTextSelection)
      frameDocument?.addEventListener('mousemove', handleHtmlHighlightHover)
      frameDocument?.addEventListener('mouseleave', scheduleHoverClose)
      watchHtmlReflow(frame)
      syncHtmlHighlights(focusRequest?.annotationId)
      applyMode()
      return
    }

    pageCount = 0
    const img = document.createElement('img')
    img.alt = artifact.name
    objectUrl = bytes ? URL.createObjectURL(new Blob([bytes.slice()], { type: artifact.mimeType })) : artifact.source.type === 'linked' ? artifact.source.uri : null
    if (!objectUrl) { error = 'Artifact data is unavailable.'; return }
    img.src = objectUrl
    await img.decode()
    if (generation !== renderGeneration) return
    // eslint-disable-next-line svelte/no-dom-manipulating -- Annotorious requires a caller-owned image element.
    surface.appendChild(img)
    installAnnotator(img, img.naturalWidth, img.naturalHeight)
  }

  function chooseArtifact(id: string): void {
    activeId = id || null
    pageIndex = 0
    const mime = artifacts.find(a => a.id === id)?.mimeType
    mode = mime === 'application/pdf' || mime === 'text/html' ? 'text' : 'region'
  }

  function changePage(delta: number): void {
    pageIndex = Math.max(0, Math.min(pageIndex + delta, pageCount - 1))
  }

  $effect(() => {
    const artifact = activeArtifact
    const page = pageIndex
    if (!artifact || !surface) { cleanupSurface(); return }
    void renderArtifact(artifact, page).catch(err => { error = err instanceof Error ? err.message : String(err) })
  })

  $effect(() => { void mode; void tool; applyMode() })

  $effect(() => {
    void anchors; void activeId; void pageIndex; void focusRequest; void grounding
    if (isHtml) syncHtmlHighlights(focusRequest?.annotationId)
    else syncAnnotations()
  })

  $effect(() => {
    const request = focusRequest
    if (!request) return
    const ref = anchors.find(candidate => candidate.annotationId === request.annotationId)
    if (!ref) return
    activeId = ref.anchor.artifactId
    pageIndex = ref.anchor.pageIndex ?? 0
    mode = 'text'
  })

  $effect(() => {
    if (!activeId && artifacts.length > 0) activeId = artifacts[0]!.id
    if (activeId && !artifacts.some(a => a.id === activeId)) activeId = artifacts[0]?.id ?? null
  })

  onDestroy(cleanupSurface)
</script>

<div class="artifact-viewer">
  <div class="artifact-toolbar">
    <select value={activeId ?? ''} onchange={e => chooseArtifact(e.currentTarget.value)} aria-label="Artifact">
      {#each artifacts as artifact (artifact.id)}
        <option value={artifact.id}>{artifact.name}</option>
      {/each}
    </select>
    <button onclick={onadd} title="Add image, PDF, or HTML">＋</button>
    {#if activeArtifact}<button onclick={() => onremove(activeArtifact.id)} title="Remove artifact">−</button>{/if}
  </div>

  {#if activeArtifact}
    <div class="artifact-tools">
      {#if isPdf || isHtml}
        <button class:active={mode === 'text'} onclick={() => mode = 'text'}>Text</button>
      {/if}
      {#if !isHtml}<button class:active={mode === 'region'} onclick={() => mode = 'region'}>Region</button>{/if}
      {#if mode === 'region'}
        <button class:active={tool === 'rectangle'} onclick={() => tool = 'rectangle'}>□</button>
        <button class:active={tool === 'polygon'} onclick={() => tool = 'polygon'}>⬠</button>
      {/if}
      {#if isPdf && pageCount > 0}
        <span class="page-controls">
          <button disabled={pageIndex === 0} onclick={() => changePage(-1)}>‹</button>
          <span>{pageIndex + 1}/{pageCount}</span>
          <button disabled={pageIndex + 1 >= pageCount} onclick={() => changePage(1)}>›</button>
        </span>
      {/if}
    </div>
  {/if}

  {#if error}<div class="artifact-error">{error}</div>{/if}
  {#if artifacts.length === 0}
    <button class="artifact-empty" onclick={onadd}>Add an image, PDF, or HTML</button>
  {/if}
  <div class="artifact-surface" bind:this={surface}></div>
</div>

{#if selectionPopup && pendingText}
  <!-- A NEW selection with no relation-fill armed — the transcript's popup
       idiom: hover-menu card + `kind: "excerpt…"` item, small-caps action
       header, anchored right at the selection. -->
  <button class="dlg-backdrop selection-popup-backdrop" onclick={clearPendingText} aria-label="Dismiss"></button>
  <div class="selection-popup placement-{selectionPopup.placement}" role="group" style="left:{selectionPopup.x}px; top:{selectionPopup.y}px">
    <span class="sp-type">Anchor selection</span>
    <button onclick={commitTextSelection}>{pendingText.selector?.type === 'text' ? excerptLabel(pendingText.selector.exact) : 'selection'}</button>
  </div>
{/if}

{#if highlightHoverMenu}
  <!-- Hover menu over existing highlights (transcript slot-fill idiom):
       appears while hovering, lists every annotation under the cursor so
       OVERLAPPING highlights are each individually reachable. While a
       relation-fill is armed, clicking an item links it as evidence;
       otherwise the menu is the management surface — each item has a
       delete ×, the one place an artifact annotation can be removed. -->
  <div
    class="selection-popup placement-{highlightHoverMenu.placement}" role="group"
    style="left:{highlightHoverMenu.x}px; top:{highlightHoverMenu.y}px"
    onmouseenter={cancelHoverClose} onmouseleave={scheduleHoverClose}
  >
    <span class="sp-type">{grounding ? grounding.prompt : 'annotations'}</span>
    {#each highlightHoverMenu.items as item (item.annotationId)}
      {#if grounding}
        <button onmouseenter={() => flashRegion(item.annotationId)} onmouseleave={unflashRegion} onclick={() => pickHoverItem(item.annotationId)}>{item.label}</button>
      {:else}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="hover-item" onmouseenter={() => flashRegion(item.annotationId)} onmouseleave={unflashRegion}>
          <span class="hover-item-label">{item.label}</span>
          {#each entityLinks[item.annotationId] ?? [] as entity (entity.id)}
            <button class="entity-link" title="Refers to {entity.name} — click to unlink" onclick={() => onunlinkentity?.(item.annotationId, entity.id)}>→ {entity.name}</button>
          {/each}
          {#if onlinkentity}
            <button class="link-btn" title="Link to an entity" onclick={(e) => { const at = { x: e.clientX, y: e.clientY }; highlightHoverMenu = null; cancelHoverClose(); onlinkentity(item.annotationId, at.x, at.y) }}>link…</button>
          {/if}
          <button class="icon-btn danger" title="Delete annotation" onclick={() => deleteHoverItem(item.annotationId)}>×</button>
        </div>
      {/if}
    {/each}
  </div>
{/if}


<style>
  .artifact-viewer { height: 100%; display: flex; flex-direction: column; min-height: 0; color: #eee; background: #111; }
  .artifact-toolbar, .artifact-tools { display: flex; align-items: center; gap: 4px; padding: 4px; border-bottom: 1px solid #333; }
  .artifact-toolbar select { flex: 1; min-width: 0; }
  button, select { font: inherit; font-size: 0.75rem; }
  button { border: 1px solid #aaa; border-radius: 3px; background: #fff; color: #222; padding: 2px 6px; }
  button:hover:not(:disabled) { background: #f2f2f2; }
  button.active { background: #fff; color: #222; border-color: var(--color-primary); }
  button:disabled { opacity: 0.4; }
  .page-controls { margin-left: auto; display: flex; align-items: center; gap: 4px; font-size: 0.7rem; }

  /* ── Selection popup — the transcript's popup idiom, deliberately: the
     slot-fill hover-menu's card + menu-item buttons (App.svelte
     `.hover-menu`) with the mention card's small-caps action header
     (`.mh-type`), anchored with the same above/below flip and
     transparent-backdrop-to-dismiss as the entity-link popup. ── */
  /* !important: this component's generic `button:hover:not(:disabled)`
     rule above (0,2,1) otherwise outweighs a single class selector here
     (0,1,0 / 0,2,0 with :hover) and paints the "invisible" full-viewport
     backdrop a visible gray the moment the cursor is anywhere on screen —
     which it always is, right after the drag that opened this popup. */
  .selection-popup-backdrop, .selection-popup-backdrop:hover { z-index: 999; background: transparent !important; }
  .selection-popup {
    position: fixed; z-index: 1000; min-width: 160px;
    background: var(--color-bg-0); color: var(--color-text-1);
    border: 1px solid var(--color-border); border-radius: 0;
    box-shadow: var(--shadow-menu-sm, 0 2px 8px rgba(0, 0, 0, 0.25));
    padding: 3px 0; display: flex; flex-direction: column;
    transform: translateX(-50%);
  }
  .selection-popup.placement-above { transform: translateX(-50%) translateY(-100%); }
  .selection-popup .sp-type {
    padding: 0.3rem 0.4rem 0.1rem;
    font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em;
    color: var(--color-text-muted); white-space: nowrap;
  }
  .selection-popup button, .selection-popup button:hover:not(:disabled) {
    border: none; border-radius: 0; background: none;
    padding: 0.35rem 0.4rem; text-align: left;
    font-size: 0.82rem; width: 100%; white-space: nowrap;
    color: var(--color-text-1);
  }
  .selection-popup button:hover:not(:disabled) { background: var(--color-primary-light); }
  .selection-popup .hover-item {
    display: flex; align-items: center; gap: 4px;
    padding: 0.2rem 0.25rem 0.2rem 0.4rem; font-size: 0.82rem; white-space: nowrap;
  }
  .selection-popup .hover-item:hover { background: var(--color-bg-2); }
  .selection-popup .hover-item-label { flex: 1; }
  .selection-popup .hover-item .icon-btn, .selection-popup .hover-item .icon-btn:hover:not(:disabled) {
    width: auto; padding: 0 0.3rem; border: none; background: transparent; color: var(--color-text-placeholder);
  }
  .selection-popup .hover-item .icon-btn:hover:not(:disabled) { background: var(--color-danger-light); color: var(--color-danger); }
  .selection-popup .hover-item .link-btn, .selection-popup .hover-item .entity-link {
    width: auto; padding: 0 0.3rem; border: none; background: transparent; font-size: 0.78rem;
    color: var(--color-text-placeholder);
  }
  .selection-popup .hover-item .entity-link { color: var(--color-text-2); font-weight: 600; }
  .selection-popup .hover-item .entity-link:hover:not(:disabled) { text-decoration: line-through; background: transparent; }
  .artifact-surface { flex: 1; min-height: 0; overflow: auto; padding: 8px; position: relative; }
  .artifact-surface :global(.a9s-annotationlayer) { z-index: 2; }
  .artifact-surface :global(.artifact-pdf-text) {
    position: absolute;
    inset: 0;
    z-index: 3;
    overflow: clip;
    line-height: 1;
    text-align: initial;
    letter-spacing: normal;
    word-spacing: normal;
    transform-origin: 0 0;
    -webkit-text-size-adjust: none;
    text-size-adjust: none;
    --min-font-size: 1;
    --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
    --min-font-size-inv: calc(1 / var(--min-font-size));
  }
  .artifact-surface :global(.artifact-pdf-text :is(span, br)) {
    color: transparent;
    position: absolute;
    white-space: pre;
    cursor: text;
    transform-origin: 0 0;
    user-select: text;
  }
  .artifact-surface :global(.artifact-pdf-text > :not(.markedContent)),
  .artifact-surface :global(.artifact-pdf-text .markedContent span:not(.markedContent)) {
    --font-height: 0;
    --scale-x: 1;
    --rotate: 0deg;
    font-size: calc(var(--text-scale-factor) * var(--font-height));
    transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
  }
  .artifact-surface :global(.artifact-pdf-text .markedContent) { display: contents; }
  .artifact-surface :global(.artifact-pdf-text ::selection) { background: rgba(40, 120, 255, 0.35); color: transparent; }
  .artifact-surface :global(.artifact-pdf-text .endOfContent) { display: none; }
  .artifact-surface :global(.artifact-text-highlights) { position: absolute; inset: 0; z-index: 1; pointer-events: none; }
  .artifact-surface :global(.artifact-text-highlight) { position: absolute; background: rgba(255, 208, 0, 0.32); outline: 1px solid rgba(255, 208, 0, 0.75); }
  .artifact-surface :global(img), .artifact-surface :global(canvas) { max-width: none; }
  .artifact-surface :global(.artifact-html-frame) { display: block; width: 100%; min-height: 100%; border: 0; background: white; }
  .artifact-error { color: #ffb4b4; padding: 8px; font-size: 0.75rem; }
  .artifact-empty { margin: auto; }
</style>
