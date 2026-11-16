import { describe, expect, it } from 'vitest'
import {
  HTML_ARTIFACT_SANDBOX,
  canonicalHtmlText,
  htmlArtifactSrcdoc,
  htmlRangeFromOffsets,
  htmlRangeOffsets,
} from '../src/artifact-html.js'

describe('embedded HTML artifacts', () => {
  it('uses a same-origin sandbox without active-content capabilities and injects a network-denying CSP', () => {
    expect(HTML_ARTIFACT_SANDBOX.split(/\s+/)).toEqual(['allow-same-origin'])
    expect(HTML_ARTIFACT_SANDBOX).not.toMatch(/allow-(scripts|forms|top-navigation|popups)/)
    const srcdoc = htmlArtifactSrcdoc('<html><head><title>Manual</title></head><body><form><script>bad()</script></form></body></html>')
    expect(srcdoc).toContain('Content-Security-Policy')
    expect(srcdoc).toContain("default-src 'none'")
    expect(srcdoc).toContain("form-action 'none'")
    expect(srcdoc).toContain('data-mumo-artifact-layout')
    expect(srcdoc).toContain('max-width: 100%')
    expect(srcdoc).toContain('@media (max-width: 520px)')
  })

  it('round-trips canonical offsets through nested semantic markup', () => {
    document.body.innerHTML = '<article><h1>Manual</h1><p>The <strong>default entry</strong> code is 7423.</p><style>ignored</style></article>'
    const root = document.querySelector('article')!
    expect(canonicalHtmlText(root)).toBe('ManualThe default entry code is 7423.')
    const text = canonicalHtmlText(root)
    const start = text.indexOf('default entry')
    const range = htmlRangeFromOffsets(root, start, start + 'default entry'.length, 'default entry')!
    expect(range.toString()).toBe('default entry')
    expect(htmlRangeOffsets(root, range)).toEqual({ start, end: start + 'default entry'.length, exact: 'default entry' })
  })

  it('recovers a moved excerpt by its exact quote', () => {
    document.body.innerHTML = '<main><p>Preface inserted.</p><p>Increase each digit by 1.</p></main>'
    const root = document.querySelector('main')!
    const recovered = htmlRangeFromOffsets(root, 0, 25, 'Increase each digit by 1.')
    expect(recovered?.toString()).toBe('Increase each digit by 1.')
  })
})
