import type { ArtifactRectangleJSON } from '@mumo/core'

/** Same-origin access is needed to read selections. Active capabilities stay absent. */
export const HTML_ARTIFACT_SANDBOX = 'allow-same-origin'

const ARTIFACT_CSP = "default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; navigate-to 'none'; base-uri 'none'"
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

/** Add a defense-in-depth CSP to an embedded document. The iframe sandbox still
 * supplies the primary script/form/navigation boundary. */
export function htmlArtifactSrcdoc(source: string): string {
  const policy = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">${ARTIFACT_REFLOW_STYLE}`
  if (/<head(?:\s[^>]*)?>/i.test(source)) return source.replace(/<head(?:\s[^>]*)?>/i, match => `${match}${policy}`)
  if (/<html(?:\s[^>]*)?>/i.test(source)) return source.replace(/<html(?:\s[^>]*)?>/i, match => `${match}<head>${policy}</head>`)
  return `<!doctype html><html><head>${policy}</head><body>${source}</body></html>`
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
