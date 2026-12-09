import { describe, expect, it } from 'vitest'
import type { LogicAct, LogicRelationRef, LogicRow } from '../src/index.js'
import { focusNeighborhood, layoutGraph, projectGraph, transformationLaneOrder } from '../src/index.js'

function relation(id: string, targetId: string, label: string, kind: LogicRelationRef['kind'] = 'participant', patch: Partial<LogicRelationRef> = {}): LogicRelationRef {
  return { id, targetId, label, kind, ...patch }
}

/** A grounding act as the model derives it — the graph reads presenters
 *  (introduction lanes) and `computed` acts (application lanes) from these. */
function act(participantId: string, label: string, patch: Partial<LogicAct> = {}): LogicAct {
  return {
    annId: `act-${participantId}-${patch.computed ? 'c' : 's'}`, participantId, participantLabel: label,
    participantFromAnchor: true, stance: 'holds', computed: false, mode: 'said', phase: 'presents', atSeconds: null, evidenceActions: [],
    ...patch,
  }
}
const said = (participantId: string, label: string, patch: Partial<LogicAct> = {}): LogicAct => act(participantId, label, patch)
const computed = (participantId: string, label: string, patch: Partial<LogicAct> = {}): LogicAct => act(participantId, label, { computed: true, ...patch })

function row(id: string, patch: Partial<LogicRow> = {}): LogicRow {
  return {
    id,
    participant: '',
    atSeconds: null,
    transcriptOrder: null,
    source: `${id} = 1`,
    name: id,
    epistemicStatus: 'unspecified',
    label: null,
    acts: [],
    ratifiers: [],
    hasStandingChallenge: false,
    inCommonGround: false,
    groundingState: 'none',
    grounding: { introducedBy: [], introducedAt: null, groundedAt: null, latencySeconds: null, uptakeMode: null, disputedAt: null, repairedAt: null, droppedAt: null, replacedBy: null, replacedAt: null, troubleCount: 0, troubleAt: null, troubleSeconds: 0 },
    relations: {
      'supported-by': [],
      'challenged-by': [],
    },
    diagnostics: [],
    ...patch,
  }
}

// b depends on a — the same shape resolution.dependenciesByCellId holds.
const dependencies = new Map([['b', ['a']]])

describe('computation graph projections', () => {
  it('shows evaluated values in explicit performer lanes and preserves dependencies', () => {
    const rows = [
      row('a', { output: { value: '[7, 4, 2, 3]' }, acts: [computed('p1', 'Director')] }),
      row('b', { source: 'b = addOne(a)', output: { value: '[8, 4, 2, 3]' }, acts: [computed('p2', 'Actor')] }),
    ]
    const projection = projectGraph(dependencies, rows)
    const applications = projection.nodes.filter(node => node.kind === 'application')
    expect(applications.map(node => node.lanes?.[0]?.label)).toEqual(['Director', 'Actor'])
    expect(applications.map(node => node.label)).toEqual(['[7, 4, 2, 3]', '[8, 4, 2, 3]'])
    expect(applications[1]?.detail).toBe('addOne(a)')
    expect(projection.edges).toEqual([
      expect.objectContaining({ source: 'application:a', target: 'application:b', kind: 'data', name: 'addOne(a)' }),
      expect.objectContaining({ source: 'introduction:a', target: 'application:a', kind: 'introduction' }),
      expect.objectContaining({ source: 'introduction:b', target: 'application:b', kind: 'introduction' }),
    ])
  })

  it('stratifies transformations by transcript utterance and performer at once', () => {
    const rows = [
      row('a', {
        participant: 'DIR', atSeconds: 3, transcriptOrder: 0, utteranceId: 'utt-1', utteranceText: 'the original code',
        output: { value: '[7, 4, 2, 3]' },
        acts: [computed('p1', 'Director')],
      }),
      row('b', {
        participant: 'ACT', atSeconds: 5, transcriptOrder: 1, utteranceId: 'utt-2', utteranceText: 'try eight first',
        output: { value: '[8, 4, 2, 3]' },
        acts: [computed('p2', 'Actor')],
      }),
    ]
    const projection = projectGraph(dependencies, rows)
    const layout = layoutGraph(projection)
    expect(layout.layers.map(layer => layer.key)).toEqual(['transcript:utt-1', 'transcript:utt-2'])
    expect(layout.map.get('introduction:a')!.x).not.toBe(layout.map.get('introduction:b')!.x)
    // Computation time is implicit: the application sits in the same
    // temporal layer as the utterance that expressed its result.
    expect(layout.map.get('application:a')!.y).toBeLessThan(layout.map.get('introduction:b')!.y)
  })

  it('keeps the complete authored transformation visible and sizes its node for wrapping', () => {
    const source = 'b = concatenate(partial_code, add_one(default_code[3]))'
    const projection = projectGraph(dependencies, [row('b', { source })])
    const node = projection.nodes.find(candidate => candidate.kind === 'introduction')!
    expect(node.detail).toBe('concatenate(partial_code, add_one(default_code[3]))')
    expect(node.detail).not.toContain('…')
    expect(node.height).toBeGreaterThan(71)
  })

  it('omits a later-to-earlier dependency from the chronological transformation view', () => {
    const backwards = new Map([['a', ['b']]])
    const projection = projectGraph(backwards, [
      row('a', { atSeconds: 3, transcriptOrder: 0, utteranceId: 'early', output: { value: 'early' } }),
      row('b', { atSeconds: 8, transcriptOrder: 1, utteranceId: 'late', output: { value: 'late' } }),
    ])
    const layout = layoutGraph(projection)
    expect(layout.map.get('introduction:a')!.y).toBeLessThan(layout.map.get('introduction:b')!.y)
    expect(projection.edges).not.toContainEqual(expect.objectContaining({ kind: 'data' }))
  })

  it('freezes participant columns when a focused neighborhood hides other lanes', () => {
    const rows = [
      row('a', { acts: [computed('p1', 'Director')] }),
      row('b', { acts: [computed('p2', 'Actor')] }),
    ]
    const full = projectGraph(new Map(), rows)
    const lanes = transformationLaneOrder(full)
    const fullLayout = layoutGraph(full, lanes)
    const focused = focusNeighborhood(full, 'application:a')
    const focusedLayout = layoutGraph(focused, lanes)

    expect(focusedLayout.lanes.map(lane => lane.id)).toEqual(lanes.map(lane => lane.id))
    expect(focusedLayout.map.get('application:a')!.x).toBe(fullLayout.map.get('application:a')!.x)
  })

  it('keeps introduction and application attribution, times, and navigation separate', () => {
    // DIR says it; ACT is the one who derives it (a later holds-act tagged
    // computed) — introduction and application sit in different lanes.
    const projection = projectGraph(dependencies, [row('a', {
      atSeconds: 10, transcriptOrder: 2, utteranceId: 'utt-a',
      acts: [said('dir', 'DIR', { role: 'Director' }), computed('act', 'ACT', { role: 'Actor', phase: 'accepts' })],
    })])
    const introduction = projection.nodes.find(node => node.id === 'introduction:a')!
    const application = projection.nodes.find(node => node.id === 'application:a')!
    expect(introduction).toMatchObject({
      laneIds: ['dir'], lanes: [{ id: 'dir', label: 'DIR', subtitle: 'Director' }],
      layerTime: 10, navigate: { type: 'anchor', id: 'a', atSeconds: 10 },
    })
    expect(application).toMatchObject({
      laneIds: ['act'], lanes: [{ id: 'act', label: 'ACT', subtitle: 'Actor' }],
      layerTime: 10, navigate: { type: 'computation', id: 'a', atSeconds: 10 },
    })
    expect(projection.edges).toContainEqual(expect.objectContaining({
      source: introduction.id, target: application.id, kind: 'introduction',
    }))
  })

  it('spans joint computation across existing participant columns without a combined lane', () => {
    const projection = projectGraph(dependencies, [row('a', {
      acts: [computed('act', 'ACT'), computed('dir', 'DIR')],
    })])
    const layout = layoutGraph(projection)
    const application = layout.map.get('application:a')!
    expect(layout.lanes.map(lane => lane.label)).toEqual(['ACT', 'DIR'])
    expect(layout.lanes.map(lane => lane.label)).not.toContain('ACT + DIR')
    expect(application.width).toBeGreaterThan(220)
    expect(application.x).toBe((layout.lanes[0]!.x + layout.lanes[1]!.x) / 2)
  })

  it('places artifact excerpts by introductions and time-positioned action evidence by applications', () => {
    const artifactAnchor = {
      type: 'artifact' as const, artifactId: 'manual',
      selector: { type: 'text' as const, exact: 'default entry code', start: 4, end: 22, regions: [] },
    }
    const projection = projectGraph(dependencies, [row('a', {
      atSeconds: 2, transcriptOrder: 1, utteranceId: 'utt',
      acts: [said('dir', 'DIR'), computed('act', 'ACT', { phase: 'accepts' })],
      relations: {
        ...row('a').relations,
        'supported-by': [
          relation('manual-rel', 'manual-excerpt', 'Manual · “default entry code”', 'annotation', {
            artifactAnchor, artifactLane: { id: 'manual', label: 'Manual' },
          }),
          relation('action-rel', 'keypad-entry', '1534', 'annotation', {
            isAction: true, atSeconds: 6, endSeconds: 6.2,
            actionActors: [{ id: 'act', label: 'ACT', role: 'Actor' }],
          }),
        ],
      },
    })], 'transformations')
    const artifact = projection.nodes.find(node => node.kind === 'artifact')!
    const action = projection.nodes.find(node => node.kind === 'action')!
    expect(artifact).toMatchObject({
      laneIds: ['__artifact__'], lanes: [{ id: '__artifact__', label: 'INSTR', kind: 'artifact' }],
      layerKey: 'transcript:utt', layerLabel: '00:00:02.000',
      navigate: { type: 'annotation', id: 'manual-excerpt' },
    })
    expect(action).toMatchObject({ laneIds: ['act'], layerTime: 6, navigate: { type: 'action', id: 'keypad-entry', atSeconds: 6 } })
    expect(projection.edges).toContainEqual(expect.objectContaining({ source: artifact.id, target: 'introduction:a' }))
    expect(projection.edges).toContainEqual(expect.objectContaining({ source: 'application:a', target: action.id }))
    expect(artifact.layerKey).toBe(projection.nodes.find(node => node.id === 'introduction:a')?.layerKey)
  })

  it('renders a timed act by another participant as an uptake node in their lane', () => {
    const projection = projectGraph(dependencies, [row('a', {
      atSeconds: 10, transcriptOrder: 2, utteranceId: 'utt-a',
      acts: [
        said('dir', 'DIR', { atSeconds: 10 }),
        said('act', 'ACT', { annId: 'ok', phase: 'accepts', atSeconds: 14, utteranceText: 'okay' }),
        said('act', 'ACT', { annId: 'no', phase: 'disputes', stance: 'disputes', atSeconds: 20, utteranceText: 'wait no' }),
      ],
    })])
    const uptake = projection.nodes.filter(node => node.kind === 'acknowledge')
    expect(uptake.map(node => [node.laneIds, node.subtitle])).toEqual([
      [['act'], '✓ grounds a'], [['act'], '✗ disputes a'],
    ])
    expect(projection.edges).toContainEqual(expect.objectContaining({ target: 'acknowledge:a:ok', kind: 'grounded' }))
    expect(projection.edges).toContainEqual(expect.objectContaining({ target: 'acknowledge:a:no', kind: 'challenged' }))
  })

  it('limits a focused view to the selected node and direct neighbors', () => {
    const projection = projectGraph(new Map([['b', ['a']], ['c', ['b']]]), [row('a'), row('b'), row('c')])
    const focused = focusNeighborhood(projection, 'introduction:b')
    expect(focused.nodes.map(node => node.id).sort()).toEqual(['introduction:a', 'introduction:b', 'introduction:c'])
  })
})
