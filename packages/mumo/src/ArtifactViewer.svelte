<script lang="ts">
  import { createImageAnnotator, ShapeType } from '@annotorious/annotorious'
  import type { ImageAnnotation, ImageAnnotator } from '@annotorious/annotorious'
  import { onDestroy } from 'svelte'
  import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
  import type {
    AnchorJSON, ArtifactGeometryJSON, ArtifactJSON, ArtifactRectangleJSON,
  } from '@mumo/core'
  import {
    HTML_ARTIFACT_SANDBOX, canonicalHtmlText, htmlArtifactSrcdoc,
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
    oncancelground = () => {},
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
    grounding?: { cellLabel: string; relationLabel: string } | null
    focusRequest?: { annotationId: string; requestId: number } | null
    oncancelground?: () => void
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
  let renderedWidth = 0
  let renderedHeight = 0

  const activeArtifact = $derived(artifacts.find(a => a.id === activeId) ?? null)
  const isPdf = $derived(activeArtifact?.mimeType === 'application/pdf')
  const isHtml = $derived(activeArtifact?.mimeType === 'text/html')

  function cleanupSurface(): void {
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
        Object.assign(el.style, {
          left: `${rect.x * 100}%`, top: `${rect.y * 100}%`,
          width: `${rect.width * 100}%`, height: `${rect.height * 100}%`,
        })
        layer.appendChild(el)
      }
    }
    container.appendChild(layer)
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
    pendingText = null
    window.getSelection()?.removeAllRanges()
  }

  function captureTextSelection(): void {
    if (isHtml) { captureHtmlTextSelection(); return }
    if (mode !== 'text' || !textLayer || !activeId) return
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) { pendingText = null; return }
    const range = selection.getRangeAt(0)
    if (!textLayer.contains(range.commonAncestorContainer)) { pendingText = null; return }
    const before = range.cloneRange()
    before.selectNodeContents(textLayer)
    before.setEnd(range.startContainer, range.startOffset)
    const exact = selection.toString()
    const start = before.toString().length
    const hostRect = annotator?.element.getBoundingClientRect()
    if (!exact || !hostRect?.width || !hostRect.height) { pendingText = null; return }
    const regions: ArtifactRectangleJSON[] = Array.from(range.getClientRects()).map(rect => ({
      x: (rect.left - hostRect.left) / hostRect.width,
      y: (rect.top - hostRect.top) / hostRect.height,
      width: rect.width / hostRect.width,
      height: rect.height / hostRect.height,
    })).filter(rect => rect.width > 0 && rect.height > 0)
    pendingText = {
      type: 'artifact', artifactId: activeId, pageIndex,
      selector: { type: 'text', exact, start, end: start + exact.length, regions },
    }
  }

  function captureHtmlTextSelection(): void {
    if (mode !== 'text' || !activeId) return
    const document = htmlDocument()
    const root = htmlRoot()
    const selection = htmlFrame?.contentWindow?.getSelection()
    if (!document || !root || !selection || selection.rangeCount === 0 || selection.isCollapsed) { pendingText = null; return }
    const range = selection.getRangeAt(0)
    if (!root.contains(range.commonAncestorContainer)) { pendingText = null; return }
    const offsets = htmlRangeOffsets(root, range)
    if (!offsets?.exact || canonicalHtmlText(root).slice(offsets.start, offsets.end) !== offsets.exact) { pendingText = null; return }
    pendingText = {
      type: 'artifact', artifactId: activeId,
      selector: { type: 'text', ...offsets, regions: normalizedHtmlRegions(range, document) },
    }
  }

  function commitTextSelection(): void {
    if (!pendingText) return
    oncreate(crypto.randomUUID(), pendingText)
    pendingText = null
    if (isHtml) htmlFrame?.contentWindow?.getSelection()?.removeAllRanges()
    else window.getSelection()?.removeAllRanges()
  }

  async function renderArtifact(artifact: ArtifactJSON, requestedPage: number): Promise<void> {
    cleanupSurface()
    const generation = renderGeneration
    error = ''
    pendingText = null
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
      frame.setAttribute('sandbox', HTML_ARTIFACT_SANDBOX)
      frame.referrerPolicy = 'no-referrer'
      frame.srcdoc = htmlArtifactSrcdoc(new TextDecoder().decode(bytes))
      await new Promise<void>((resolve, reject) => {
        frame.addEventListener('load', () => resolve(), { once: true })
        frame.addEventListener('error', () => reject(new Error('Could not render the HTML artifact.')), { once: true })
        surface.appendChild(frame)
      })
      if (generation !== renderGeneration) return
      htmlFrame = frame
      const frameDocument = frame.contentDocument
      frameDocument?.addEventListener('click', (event: MouseEvent) => event.preventDefault())
      frameDocument?.addEventListener('submit', (event: SubmitEvent) => event.preventDefault())
      frameDocument?.addEventListener('mouseup', captureTextSelection)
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
    void anchors; void activeId; void pageIndex; void focusRequest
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
  {#if grounding}
    <div class="grounding-banner">
      Draw a region or select PDF/HTML text to mark {grounding.relationLabel} evidence for <strong>{grounding.cellLabel}</strong>.
      <button onclick={oncancelground}>Cancel</button>
    </div>
  {/if}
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
      {:else if pendingText}
        <button class="anchor-selection" onclick={commitTextSelection}>Anchor selection</button>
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

<style>
  .artifact-viewer { height: 100%; display: flex; flex-direction: column; min-height: 0; color: #eee; background: #111; }
  .artifact-toolbar, .artifact-tools { display: flex; align-items: center; gap: 4px; padding: 4px; border-bottom: 1px solid #333; }
  .grounding-banner { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-bottom: 1px solid #665b28; background: #302b18; font-size: 0.72rem; }
  .grounding-banner button { margin-left: auto; }
  .artifact-toolbar select { flex: 1; min-width: 0; }
  button, select { font: inherit; font-size: 0.75rem; }
  button { border: 1px solid #aaa; border-radius: 3px; background: #fff; color: #222; padding: 2px 6px; }
  button:hover:not(:disabled) { background: #f2f2f2; }
  button.active { background: #fff; border-color: var(--color-primary); }
  button:disabled { opacity: 0.4; }
  .anchor-selection { margin-left: 4px; background: #fff; }
  .page-controls { margin-left: auto; display: flex; align-items: center; gap: 4px; font-size: 0.7rem; }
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
