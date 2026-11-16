import { describe, expect, it } from 'vitest'
import type { ExpressionGraph } from '@mumo/symbolic'
import type { LogicRelationRef, LogicRow } from '../src/logic/types.js'
import { focusNeighborhood, layoutGraph, projectGraph, transformationLaneOrder } from '../src/logic/graph-projections.js'

function relation(id: string, targetId: string, label: string, kind: LogicRelationRef['kind'] = 'participant', patch: Partial<LogicRelationRef> = {}): LogicRelationRef {
  return { id, targetId, label, kind, ...patch }
}

function row(id: string, patch: Partial<LogicRow> = {}): LogicRow {
  return {
    id,
    participant: '',
    atSeconds: null,
    transcriptOrder: null,
    source: `${id} = 1`,
    name: id,
    epistemicStatus: 'unspecified',
    computationTime: null,
    relations: {
      'performed-by': [],
      'expressed-by': [],
      'available-to': [],
      'supported-by': [],
      'challenged-by': [],
    },
    availabilityEdges: [],
    availabilitySources: [],
    diagnostics: [],
    ...patch,
  }
}

const graph: ExpressionGraph = {
  nodes: [
    { id: 'term:a:root', cellId: 'a', kind: 'input', label: '1', path: 'root' },
    { id: 'cell:a', cellId: 'a', kind: 'cell', label: 'a', path: null },
    { id: 'term:b:root', cellId: 'b', kind: 'operation', label: 'add', path: 'root' },
    { id: 'cell:b', cellId: 'b', kind: 'cell', label: 'b', path: null },
  ],
  edges: [
    { id: 'a-result', source: 'term:a:root', target: 'cell:a', kind: 'result' },
    { id: 'a-to-b', source: 'cell:a', target: 'term:b:root', kind: 'data', name: 'a' },
    { id: 'b-result', source: 'term:b:root', target: 'cell:b', kind: 'result' },
  ],
}

describe('computation graph projections', () => {
  it('keeps every authored expression node in the expression view', () => {
    const projection = projectGraph(graph, [row('a'), row('b')], 'expression')
    expect(projection.nodes).toHaveLength(4)
    expect(projection.edges).toHaveLength(3)
  })

  it('shows evaluated values in explicit performer lanes and preserves dependencies', () => {
    const rows = [
      row('a', { output: { value: '[7, 4, 2, 3]' }, relations: { ...row('a').relations, 'performed-by': [relation('pa', 'p1', 'Director')] } }),
      row('b', { source: 'b = addOne(a)', output: { value: '[8, 4, 2, 3]' }, relations: { ...row('b').relations, 'performed-by': [relation('pb', 'p2', 'Actor')] } }),
    ]
    const projection = projectGraph(graph, rows, 'transformations')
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
        computationTime: { start: 4, end: 4.5 },
        relations: { ...row('a').relations, 'expressed-by': [relation('ea', 'p1', 'Director')], 'performed-by': [relation('pa', 'p1', 'Director')] },
      }),
      row('b', {
        participant: 'ACT', atSeconds: 5, transcriptOrder: 1, utteranceId: 'utt-2', utteranceText: 'try eight first',
        output: { value: '[8, 4, 2, 3]' },
        computationTime: { start: 6, end: 6.5 },
        relations: { ...row('b').relations, 'expressed-by': [relation('eb', 'p2', 'Actor')], 'performed-by': [relation('pb', 'p2', 'Actor')] },
      }),
    ]
    const projection = projectGraph(graph, rows, 'transformations')
    const layout = layoutGraph(projection, 'transformations')
    expect(layout.layers.map(layer => layer.key)).toEqual(['transcript:utt-1', 'computation:4:4.5', 'transcript:utt-2', 'computation:6:6.5'])
    expect(layout.map.get('introduction:a')!.x).not.toBe(layout.map.get('introduction:b')!.x)
    expect(layout.map.get('introduction:a')!.y).toBeLessThan(layout.map.get('application:a')!.y)
    expect(layout.map.get('application:a')!.y).toBeLessThan(layout.map.get('introduction:b')!.y)
  })

  it('keeps the complete authored transformation visible and sizes its node for wrapping', () => {
    const source = 'b = concatenate(partial_code, add_one(default_code[3]))'
    const projection = projectGraph(graph, [row('b', { source })], 'transformations')
    const node = projection.nodes.find(candidate => candidate.kind === 'introduction')!
    expect(node.detail).toBe('concatenate(partial_code, add_one(default_code[3]))')
    expect(node.detail).not.toContain('…')
    expect(node.height).toBeGreaterThan(71)
  })

  it('omits a later-to-earlier dependency from the chronological transformation view', () => {
    const backwards: ExpressionGraph = {
      nodes: graph.nodes,
      edges: [{ id: 'backward', source: 'cell:b', target: 'term:a:root', kind: 'data', name: 'b' }],
    }
    const projection = projectGraph(backwards, [
      row('a', { atSeconds: 3, transcriptOrder: 0, utteranceId: 'early', output: { value: 'early' } }),
      row('b', { atSeconds: 8, transcriptOrder: 1, utteranceId: 'late', output: { value: 'late' } }),
    ], 'transformations')
    const layout = layoutGraph(projection, 'transformations')
    expect(layout.map.get('introduction:a')!.y).toBeLessThan(layout.map.get('introduction:b')!.y)
    expect(projection.edges).not.toContainEqual(expect.objectContaining({ kind: 'data' }))
  })

  it('places asserted computation intervals on the temporal axis ahead of transcript fallback', () => {
    const projection = projectGraph(graph, [
      row('a', { atSeconds: 3, transcriptOrder: 0, utteranceId: 'utt-a' }),
      row('b', { atSeconds: 8, transcriptOrder: 1, utteranceId: 'utt-b', computationTime: { start: 2, end: 2.5 } }),
    ], 'transformations')
    const layout = layoutGraph(projection, 'transformations')
    expect(layout.layers.map(layer => layer.key)).toEqual(['computation:2:2.5', 'transcript:utt-a', 'transcript:utt-b'])
    expect(layout.map.get('application:b')!.y).toBeLessThan(layout.map.get('introduction:a')!.y)
  })

  it('freezes participant columns when a focused neighborhood hides other lanes', () => {
    const rows = [
      row('a', { relations: { ...row('a').relations, 'performed-by': [relation('pa', 'p1', 'Director')] } }),
      row('b', { relations: { ...row('b').relations, 'performed-by': [relation('pb', 'p2', 'Actor')] } }),
    ]
    const noDependencies: ExpressionGraph = { nodes: graph.nodes, edges: [] }
    const full = projectGraph(noDependencies, rows, 'transformations')
    const lanes = transformationLaneOrder(full)
    const fullLayout = layoutGraph(full, 'transformations', lanes)
    const focused = focusNeighborhood(full, 'cell:a')
    const focusedLayout = layoutGraph(focused, 'transformations', lanes)

    expect(focusedLayout.lanes.map(lane => lane.id)).toEqual(lanes.map(lane => lane.id))
    expect(focusedLayout.map.get('application:a')!.x).toBe(fullLayout.map.get('application:a')!.x)
  })

  it('keeps introduction and application attribution, times, and navigation separate', () => {
    const relations = {
      ...row('a').relations,
      'expressed-by': [relation('expressed', 'dir', 'DIR', 'participant', { role: 'Director' })],
      'performed-by': [relation('performed', 'act', 'ACT', 'participant', { role: 'Actor' })],
    }
    const projection = projectGraph(graph, [row('a', {
      atSeconds: 10, transcriptOrder: 2, utteranceId: 'utt-a', computationTime: { start: 12, end: 13 }, relations,
    })], 'transformations')
    const introduction = projection.nodes.find(node => node.id === 'introduction:a')!
    const application = projection.nodes.find(node => node.id === 'application:a')!
    expect(introduction).toMatchObject({
      laneIds: ['dir'], lanes: [{ id: 'dir', label: 'DIR', subtitle: 'Director' }],
      layerTime: 10, navigate: { type: 'grounding', id: 'a', atSeconds: 10 },
    })
    expect(application).toMatchObject({
      laneIds: ['act'], lanes: [{ id: 'act', label: 'ACT', subtitle: 'Actor' }],
      layerTime: 12, navigate: { type: 'computation', id: 'a', atSeconds: 12 },
    })
    expect(projection.edges).toContainEqual(expect.objectContaining({
      source: introduction.id, target: application.id, kind: 'introduction',
    }))
  })

  it('spans joint computation across existing participant columns without a combined lane', () => {
    const projection = projectGraph(graph, [row('a', {
      computationTime: { start: 3, end: 4 },
      relations: {
        ...row('a').relations,
        'expressed-by': [relation('expressed', 'act', 'ACT')],
        'performed-by': [relation('act', 'act', 'ACT'), relation('dir', 'dir', 'DIR')],
      },
    })], 'transformations')
    const layout = layoutGraph(projection, 'transformations')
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
    const projection = projectGraph(graph, [row('a', {
      atSeconds: 2, transcriptOrder: 1, utteranceId: 'utt', computationTime: { start: 4, end: 5 },
      relations: {
        ...row('a').relations,
        'expressed-by': [relation('dir', 'dir', 'DIR')],
        'performed-by': [relation('act', 'act', 'ACT')],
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

  it('allows an artifact to introduce a rule or perform a computation in its own lane', () => {
    const artifact = relation('manual', 'manual', 'Rulebook', 'artifact')
    const projection = projectGraph(graph, [row('a', {
      computationTime: { start: 2, end: 3 },
      relations: {
        ...row('a').relations,
        'expressed-by': [artifact],
        'performed-by': [artifact],
      },
    })], 'transformations')
    expect(projection.nodes.find(node => node.id === 'introduction:a')?.lanes)
      .toEqual([{ id: '__artifact__', label: 'INSTR', kind: 'artifact' }])
    expect(projection.nodes.find(node => node.id === 'application:a')?.lanes)
      .toEqual([{ id: '__artifact__', label: 'INSTR', kind: 'artifact' }])
    expect(layoutGraph(projection, 'transformations').lanes).toContainEqual(
      expect.objectContaining({ id: '__artifact__', label: 'INSTR', kind: 'artifact' }),
    )
  })

  it('draws evidence as an explicit incoming support or challenge', () => {
    const a = row('a')
    const b = row('b', {
      relations: {
        ...row('b').relations,
        'supported-by': [relation('support', 'artifact-1', 'Instruction sheet', 'artifact')],
        'challenged-by': [relation('challenge', 'a', 'a', 'cell')],
      },
    })
    const projection = projectGraph(graph, [a, b], 'evidence')
    expect(projection.nodes).toContainEqual(expect.objectContaining({ id: 'record:artifact-1', kind: 'artifact' }))
    expect(projection.edges).toContainEqual(expect.objectContaining({ source: 'record:artifact-1', target: 'application:b', kind: 'supported' }))
    expect(projection.edges).toContainEqual(expect.objectContaining({ source: 'application:a', target: 'application:b', kind: 'challenged' }))
  })

  it('limits a focused view to the selected node and direct neighbors', () => {
    const projection = projectGraph(graph, [row('a'), row('b')], 'expression')
    const focused = focusNeighborhood(projection, 'cell:a')
    expect(focused.nodes.map(node => node.id).sort()).toEqual(['cell:a', 'term:a:root', 'term:b:root'])
    expect(focused.nodes).not.toContainEqual(expect.objectContaining({ id: 'cell:b' }))
  })

  it('lays dependency targets below their sources', () => {
    const projection = projectGraph(graph, [row('a'), row('b')], 'expression')
    const layout = layoutGraph(projection, 'expression')
    expect(layout.map.get('cell:b')!.y).toBeGreaterThan(layout.map.get('cell:a')!.y)
  })
})
