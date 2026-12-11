import type { ArtifactRectangleJSON } from '@mumo/core'

// NOTE: deliberately NO iframe `sandbox` attribute anymore. Chromium (tested
// both the current stable and Playwright's build) crashes the whole renderer
// when drag-selecting text inside a `sandbox="allow-same-origin"` srcdoc
// iframe — the exact gesture artifact text-anchoring is built on. The
// security boundary is now active sanitization (below) plus the injected
// CSP, instead of the sandbox attribute.

const ARTIFACT_CSP = "default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'"
const ARTIFACT_REFLOW_STYLE = `<style data-mumo-artifact-layout>
  html { min-width: 0 !important; color-scheme: light; }
  html, body { box-sizing: border-box; max-width: 100% !important; }
  *, *::before, *::after { box-sizing: inherit; }
  body { min-width: 0 !important; overflow-wrap: break-word; }
  img, video, svg, canvas { max-width: 100% !important; height: auto; }
  pre { max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; }
  table { max-width: 100%; }
  @media (max-width: 520px) {
    body { margin: 0 auto !important; padding: 1rem !important; font-size: 15px; }
  }
</style>`

/** Elements that can execute or embed active content. `script` by localName
 * also catches `<svg><script>`; nested browsing contexts (iframe/frame/
 * object/embed) go too since, without the sandbox attribute, a nested frame
 * would inherit the app origin. */
const ACTIVE_ELEMENTS = new Set(['script', 'iframe', 'frame', 'object', 'embed', 'base'])

/** Build an inert document from untrusted artifact HTML. DOMParser never
 * executes content while parsing, so stripping here is race-free: script
 * elements, inline `on*` handlers, `javascript:` URLs, nested frames, and
 * author `http-equiv` metas (refresh-based navigation, CSP overrides) are
 * all removed before the markup ever reaches a live iframe. */
function sanitizeArtifactDocument(source: string): Document {
  const parsed = new DOMParser().parseFromString(source, 'text/html')
  for (const element of [...parsed.querySelectorAll('*')]) {
    if (ACTIVE_ELEMENTS.has(element.localName)) { element.remove(); continue }
    if (element.localName === 'meta' && element.hasAttribute('http-equiv')) { element.remove(); continue }
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase()
      if (name.startsWith('on')) { element.removeAttribute(attribute.name); continue }
      const value = attribute.value.trim().toLowerCase()
      if (value.startsWith('javascript:') || value.startsWith('vbscript:')) element.removeAttribute(attribute.name)
    }
  }
  return parsed
}

/** Sanitized srcdoc for an embedded HTML artifact: active content stripped,
 * CSP + reflow style injected as the first head children (DOM insertion, not
 * string splicing — markup inside comments/strings can't confuse it). */
export function htmlArtifactSrcdoc(source: string): string {
  const parsed = sanitizeArtifactDocument(source)
  const policy = parsed.createElement('meta')
  policy.setAttribute('http-equiv', 'Content-Security-Policy')
  policy.setAttribute('content', ARTIFACT_CSP)
  const styleTemplate = parsed.createElement('template')
  styleTemplate.innerHTML = ARTIFACT_REFLOW_STYLE
  parsed.head.prepend(policy, styleTemplate.content)
  return `<!doctype html>${parsed.documentElement.outerHTML}`
}

function selectableTextNodes(root: Node): Text[] {
  const document = root.ownerDocument ?? (root as Document)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = (node as Text).parentElement
      return parent?.closest('script, style, template, [data-mumo-artifact-overlay]')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT
    },
  })
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
  return nodes
}

/** Canonical HTML artifact text: the concatenation of selectable body text
 * nodes in document order. It is stable across viewport and font changes. */
export function canonicalHtmlText(root: Node): string {
  return selectableTextNodes(root).map(node => node.data).join('')
}

export function htmlRangeOffsets(root: Node, range: Range): { start: number; end: number; exact: string } | null {
  const nodes = selectableTextNodes(root)
  let cursor = 0
  let start: number | undefined
  let end: number | undefined
  for (const node of nodes) {
    const next = cursor + node.data.length
    if (node === range.startContainer) start = cursor + range.startOffset
    if (node === range.endContainer) end = cursor + range.endOffset
    cursor = next
  }
  if (start === undefined || end === undefined || end <= start) return null
  return { start, end, exact: canonicalHtmlText(root).slice(start, end) }
}

export function htmlRangeFromOffsets(root: Node, start: number, end: number, exact?: string): Range | null {
  const text = canonicalHtmlText(root)
  let resolvedStart = start
  let resolvedEnd = end
  if (resolvedStart < 0 || resolvedEnd < resolvedStart || text.slice(resolvedStart, resolvedEnd) !== exact) {
    if (!exact) return null
    resolvedStart = text.indexOf(exact)
    if (resolvedStart < 0) return null
    resolvedEnd = resolvedStart + exact.length
  }
  const nodes = selectableTextNodes(root)
  let cursor = 0
  let startPoint: { node: Text; offset: number } | null = null
  let endPoint: { node: Text; offset: number } | null = null
  for (const node of nodes) {
    const next = cursor + node.data.length
    if (!startPoint && resolvedStart >= cursor && resolvedStart <= next) startPoint = { node, offset: resolvedStart - cursor }
    if (!endPoint && resolvedEnd >= cursor && resolvedEnd <= next) endPoint = { node, offset: resolvedEnd - cursor }
    cursor = next
  }
  if (!startPoint || !endPoint) return null
  const range = (root.ownerDocument ?? (root as Document)).createRange()
  range.setStart(startPoint.node, startPoint.offset)
  range.setEnd(endPoint.node, endPoint.offset)
  return range
}

export function normalizedHtmlRegions(range: Range, document: Document): ArtifactRectangleJSON[] {
  const root = document.documentElement
  const width = Math.max(1, root.scrollWidth, root.clientWidth)
  const height = Math.max(1, root.scrollHeight, root.clientHeight)
  const xOffset = document.defaultView?.scrollX ?? 0
  const yOffset = document.defaultView?.scrollY ?? 0
  return Array.from(range.getClientRects()).map(rect => ({
    x: (rect.left + xOffset) / width,
    y: (rect.top + yOffset) / height,
    width: rect.width / width,
    height: rect.height / height,
  })).filter(rect => rect.width > 0 && rect.height > 0)
}
