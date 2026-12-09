// The file format is written here and read again in Python by hand. This
// keeps the two from drifting silently: the list of sections the writer
// can produce is published as a fixture, and pymumo's tests fail until
// every section in it is either read or explicitly declared not read
// (pymumo/tests/test_sections.py).
//
// Add a section to the writer → this test fails until the fixture is
// regenerated (UPDATE_SECTIONS_FIXTURE=1) → pymumo's test then fails until
// someone decides what Python does with it.
import { describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('sections of mm:mumo_data', () => {
  it('the published list is every section the writer produces', () => {
    const writer = readFileSync(resolve(process.cwd(), 'packages/serialization/src/mmeaf-emit.ts'), 'utf8')
    const sections = [...new Set([...writer.matchAll(/mumoData\['mm:([a-z_]+)'\]/g)].map(match => match[1]!))].sort()
    expect(sections.length).toBeGreaterThan(15)
    const fixturePath = resolve(process.cwd(), 'pymumo/tests/data/mm_sections.json')
    const published = `${JSON.stringify(sections, null, 1)}\n`
    if (process.env['UPDATE_SECTIONS_FIXTURE'] === '1') writeFileSync(fixturePath, published)
    expect(readFileSync(fixturePath, 'utf8'), 'the writer\'s sections changed: rerun with UPDATE_SECTIONS_FIXTURE=1, then make pymumo read the new one or declare it unread').toBe(published)
  })
})
