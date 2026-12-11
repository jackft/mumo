import { describe, expect, it } from 'vitest'
import {
  canonicalHtmlText,
  htmlArtifactSrcdoc,
  htmlRangeFromOffsets,
  htmlRangeOffsets,
} from '../src/artifacts/artifact-html.js'

describe('embedded HTML artifacts', () => {
  it('strips active content and injects a network-denying CSP', () => {
    const srcdoc = htmlArtifactSrcdoc('<html><head><title>Manual</title></head><body><form><script>bad()</script></form></body></html>')
    expect(srcdoc).toContain('Content-Security-Policy')
    expect(srcdoc).toContain("default-src 'none'")
    expect(srcdoc).toContain("form-action 'none'")
    expect(srcdoc).toContain('data-mumo-artifact-layout')
    expect(srcdoc).toContain('max-width: 100%')
    expect(srcdoc).toContain('@media (max-width: 520px)')
    expect(srcdoc).not.toContain('<script')
    expect(srcdoc).toContain('Manual')
  })

  it('sanitizes script vectors that string-splicing CSP injection could miss', () => {
    const srcdoc = htmlArtifactSrcdoc([
      '<!-- <head> decoy comment --><html><body>',
      '<p onclick="steal()" title="keep">Text body stays.</p>',
      '<a href="javascript:alert(1)">link</a>',
      '<svg><script>svgBad()</script></svg>',
      '<iframe srcdoc="nested"></iframe>',
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '</body></html>',
    ].join(''))
    expect(srcdoc).not.toContain('<script')
    expect(srcdoc).not.toContain('onclick')
    expect(srcdoc).not.toContain('javascript:')
    expect(srcdoc).not.toContain('<iframe')
    expect(srcdoc).not.toContain('refresh')
    expect(srcdoc).toContain('Text body stays.')
    expect(srcdoc).toContain('title="keep"')
    // The injected CSP meta is a real head child, before any body content.
    expect(srcdoc.indexOf('Content-Security-Policy')).toBeLessThan(srcdoc.indexOf('Text body stays.'))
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
