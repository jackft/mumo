import type { ExpressionGraph } from '@mumo/symbolic'
import type { LogicRow } from './types.js'
import { formatLogicTime } from './time-format.js'

export type GraphProjectionKind = 'transformations' | 'expression' | 'evidence'

export interface ProjectedLane {
  id: string
  label: string
  subtitle?: string
  kind?: 'participant' | 'entity' | 'artifact' | 'unspecified'
}

export interface ProjectedNode {
  id: string
  cellId?: string
  kind: string
  label: string
  subtitle: string
  detail?: string
  width?: number
  height?: number
  /** One id for ordinary nodes; multiple ids make a genuinely joint node span lanes. */
  laneIds?: string[]
  lanes?: ProjectedLane[]
  layerKey?: string
  layerSort?: number
  layerTie?: number
  layerLabel?: string
  layerDetail?: string
  layerTime?: number
  navigate?: { type: 'grounding' | 'computation' | 'annotation' | 'action'; id?: string; atSeconds?: number }
}

export interface ProjectedEdge {
  id: string
  source: string
  target: string
  kind: 'data' | 'result' | 'introduction' | 'supported' | 'challenged'
  name?: string
}

export interface GraphProjection {
  nodes: ProjectedNode[]
  edges: ProjectedEdge[]
}

export interface PositionedProjectedNode extends ProjectedNode { x: number; y: number; width: number; height: number }

export interface GraphLayout {
  nodes: PositionedProjectedNode[]
  map: Map<string, PositionedProjectedNode>
  lanes: Array<ProjectedLane & { x: number }>
  layers: Array<{ key: string; label: string; detail?: string; atSeconds?: number; cellId?: string; y: number; height: number }>
  width: number
  height: number
}

/** Chronological transformation diagrams never draw an edge upward. The
 * underlying relation remains available to diagnostics and other views. */
export function isForwardTransformationEdge(edge: ProjectedEdge, layout: GraphLayout): boolean {
  const source = layout.map.get(edge.source)
  const target = layout.map.get(edge.target)
  return !!source && !!target && source.y <= target.y
}

const applicationNodeId = (cellId: string): string => `application:${cellId}`
const introductionNodeId = (cellId: string): string => `introduction:${cellId}`

function hasApplicationClaim(row: LogicRow | undefined): boolean {
  return !!row && (row.computationTime !== null || row.relations['performed-by'].length > 0)
}

function transformationNodeId(row: LogicRow | undefined, cellId: string): string {
  return hasApplicationClaim(row) ? applicationNodeId(cellId) : introductionNodeId(cellId)
}

function transformationTime(row: LogicRow | undefined): number {
  if (!row) return Number.POSITIVE_INFINITY
  if (hasApplicationClaim(row)) return row.computationTime?.start ?? Number.POSITIVE_INFINITY
  return row.atSeconds ?? Number.POSITIVE_INFINITY
}

function cellLabel(row: LogicRow): string {
  if (row.name) return row.name
  const firstLine = row.source.split('\n').find(line => line.trim().length > 0)?.trim()
  if (!firstLine) return 'result'
  return firstLine.length > 24 ? `${firstLine.slice(0, 23)}…` : firstLine
}

function transformationLabel(row: LogicRow): string {
  const authored = row.source
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('//'))
    .join(' ')
  const equals = authored.indexOf('=')
  const expression = equals === -1 ? authored : authored.slice(equals + 1).trim()
  return expression
}

function participantDisplayName(value: string): string {
  const label = value.trim()
  if (!label) return 'Unknown speaker'
  return /^[A-Z\d _-]+$/.test(label)
    ? label.toLocaleLowerCase().replace(/(^|[ _-])\p{L}/gu, match => match.toLocaleUpperCase())
    : label
}

function groundingDetail(row: LogicRow): string | undefined {
  if (!row.utteranceText) return undefined
  return `${participantDisplayName(row.participant)}: ${row.utteranceText}`
}

function dependencyEdges(graph: ExpressionGraph, rows: LogicRow[] = []): ProjectedEdge[] {
  const nodeById = new Map(graph.nodes.map(node => [node.id, node]))
  const rowById = new Map(rows.map(row => [row.id, row]))
  const seen = new Set<string>()
  const edges: ProjectedEdge[] = []
  for (const edge of graph.edges) {
    const source = nodeById.get(edge.source)
    const target = nodeById.get(edge.target)
    if (!source || !target || source.cellId === target.cellId) continue
    const id = `dependency:${source.cellId}->${target.cellId}`
    if (seen.has(id)) continue
    seen.add(id)
    const targetRow = rowById.get(target.cellId)
    const sourceRow = rowById.get(source.cellId)
    // A chronological transformation view should read top-to-bottom. Keep
    // contradictory timing visible in diagnostics, not as a reverse arrow.
    if (transformationTime(sourceRow) > transformationTime(targetRow)) continue
    const label = targetRow ? transformationLabel(targetRow) : edge.name
    edges.push({
      id,
      source: transformationNodeId(sourceRow, source.cellId),
      target: transformationNodeId(rowById.get(target.cellId), target.cellId),
      kind: 'data',
      ...(label ? { name: label } : {}),
    })
  }
  return edges
}

function temporalNode(row: LogicRow, event: 'introduction' | 'application'): Pick<ProjectedNode, 'layerKey' | 'layerSort' | 'layerTie' | 'layerLabel' | 'layerDetail' | 'layerTime'> {
  if (event === 'application' && row.computationTime) {
    const { start, end } = row.computationTime
    const detail = groundingDetail(row)
    return {
      layerKey: `computation:${start}:${end}`,
      layerSort: start,
      layerTie: row.transcriptOrder ?? Number.MAX_SAFE_INTEGER,
      layerLabel: `${formatLogicTime(start)}–${formatLogicTime(end)} · computation`,
      layerTime: start,
      ...(detail ? { layerDetail: detail } : {}),
    }
  }
  if (event === 'introduction' && row.transcriptOrder !== null) {
    const detail = groundingDetail(row)
    return {
      layerKey: `transcript:${row.utteranceId ?? row.transcriptOrder}`,
      layerSort: row.atSeconds ?? row.transcriptOrder,
      layerTie: row.transcriptOrder,
      layerLabel: row.atSeconds === null ? 'Time unspecified' : formatLogicTime(row.atSeconds),
      ...(row.atSeconds !== null ? { layerTime: row.atSeconds } : {}),
      ...(detail ? { layerDetail: detail } : {}),
    }
  }
  if (event === 'introduction' && row.atSeconds !== null) {
    return {
      layerKey: `time:${row.atSeconds}`,
      layerSort: row.atSeconds,
      layerTie: Number.MAX_SAFE_INTEGER - 1,
      layerLabel: `${formatLogicTime(row.atSeconds)} · time anchor`,
      layerTime: row.atSeconds,
    }
  }
  return {
    layerKey: 'unanchored',
    layerSort: Number.POSITIVE_INFINITY,
    layerTie: Number.POSITIVE_INFINITY,
    layerLabel: 'Time unspecified',
  }
}

function cellNodes(rows: LogicRow[]): ProjectedNode[] {
  return rows.map(row => ({
    id: applicationNodeId(row.id), cellId: row.id, kind: 'cell', label: cellLabel(row), subtitle: '',
  }))
}

const unspecifiedLane: ProjectedLane = { id: 'unattributed', label: 'Unattributed', kind: 'unspecified' }
const artifactLane: ProjectedLane = { id: '__artifact__', label: 'INSTR', kind: 'artifact' }

function relationLanes(relations: LogicRow['relations']['performed-by']): ProjectedLane[] {
  return relations.map(relation => relation.kind === 'artifact'
    ? artifactLane
    : {
        id: relation.targetId,
        label: relation.label,
        kind: relation.kind === 'participant' || relation.kind === 'entity' ? relation.kind : 'entity',
        ...(relation.role ? { subtitle: relation.role } : {}),
      })
}

function laneFields(relations: LogicRow['relations']['performed-by']): Pick<ProjectedNode, 'laneIds' | 'lanes'> {
  const lanes = relationLanes(relations)
  const effective = lanes.length > 0 ? lanes : [unspecifiedLane]
  return { laneIds: effective.map(lane => lane.id), lanes: effective }
}

function explicitActorLaneFields(actors: NonNullable<LogicRow['relations']['supported-by'][number]['actionActors']> | undefined): Pick<ProjectedNode, 'laneIds' | 'lanes'> {
  const lanes: ProjectedLane[] = actors?.map(actor => ({
    id: actor.id, label: actor.label, ...(actor.role ? { subtitle: actor.role } : {}),
  })) ?? []
  const effective = lanes.length > 0 ? lanes : [unspecifiedLane]
  return { laneIds: effective.map(lane => lane.id), lanes: effective }
}

function evidenceNodes(row: LogicRow, introduction: ProjectedNode, application?: ProjectedNode): { nodes: ProjectedNode[]; edges: ProjectedEdge[] } {
  const nodes: ProjectedNode[] = []
  const edges: ProjectedEdge[] = []
  for (const type of ['supported-by', 'challenged-by'] as const) {
    for (const relation of row.relations[type]) {
      const edgeKind = type === 'supported-by' ? 'supported' : 'challenged'
      if (relation.artifactAnchor) {
        const id = `artifact:${row.id}:${relation.id}`
        nodes.push({
          id, cellId: row.id, kind: 'artifact', label: relation.label, subtitle: 'artifact excerpt',
          width: 190, height: 58,
          ...(relation.artifactLane ? {
            laneIds: [artifactLane.id],
            lanes: [artifactLane],
          } : laneFields(row.relations['expressed-by'])),
          ...temporalNode(row, 'introduction'),
          navigate: { type: 'annotation', id: relation.targetId },
        })
        edges.push({ id: `evidence:${relation.id}`, source: id, target: introduction.id, kind: edgeKind })
      } else if (relation.isAction && relation.atSeconds !== undefined) {
        const id = `action:${row.id}:${relation.id}`
        const end = relation.endSeconds ?? relation.atSeconds
        nodes.push({
          id, cellId: row.id, kind: 'action', label: relation.label, subtitle: 'action evidence',
          width: 180, height: 52, ...explicitActorLaneFields(relation.actionActors),
          layerKey: `action:${relation.targetId}`, layerSort: relation.atSeconds,
          layerTie: row.transcriptOrder ?? Number.MAX_SAFE_INTEGER,
          layerLabel: `${formatLogicTime(relation.atSeconds)}–${formatLogicTime(end)} · action`,
          layerTime: relation.atSeconds,
          navigate: { type: 'action', id: relation.targetId, atSeconds: relation.atSeconds },
        })
        // Actions occur after the computation they evidence in this temporal
        // view, so connect forward to the observation instead of drawing an
        // upward evidence arrow.
        if (relation.atSeconds >= transformationTime(row)) {
          edges.push({ id: `evidence:${relation.id}`, source: application?.id ?? introduction.id, target: id, kind: edgeKind })
        }
      }
    }
  }
  return { nodes, edges }
}

export function projectGraph(graph: ExpressionGraph, rows: LogicRow[], kind: GraphProjectionKind): GraphProjection {
  if (kind === 'transformations') {
    const nodes: ProjectedNode[] = []
    const edges = dependencyEdges(graph, rows)
    for (const row of rows) {
        const applicationClaimed = hasApplicationClaim(row)
        const output = row.output?.error ? `⚠ ${row.output.error}` : row.output?.value ?? 'unevaluated'
        const detail = transformationLabel(row)
        const detailLines = Math.max(1, Math.ceil(detail.length / 34))
        const introduction: ProjectedNode = {
          id: introductionNodeId(row.id), cellId: row.id, kind: 'introduction',
          label: applicationClaimed ? cellLabel(row) : output,
          subtitle: applicationClaimed ? 'introduced' : `${row.name ?? 'anonymous cell'} · introduced`,
          ...(applicationClaimed ? {} : { detail, height: 58 + detailLines * 13 }),
          width: applicationClaimed ? 190 : 220,
          ...(applicationClaimed ? { height: 54 } : {}),
          ...laneFields(row.relations['expressed-by']), ...temporalNode(row, 'introduction'),
          navigate: { type: 'grounding', id: row.id, ...(row.atSeconds !== null ? { atSeconds: row.atSeconds } : {}) },
        }
        const application: ProjectedNode | undefined = applicationClaimed ? {
          id: applicationNodeId(row.id), cellId: row.id, kind: 'application', label: output,
          subtitle: row.name ?? 'anonymous cell', detail, width: 220,
          height: 58 + detailLines * 13,
          ...laneFields(row.relations['performed-by']), ...temporalNode(row, 'application'),
          navigate: row.computationTime
            ? { type: 'computation', id: row.id, atSeconds: row.computationTime.start }
            : { type: 'computation', id: row.id },
        } : undefined
        nodes.push(introduction)
        if (application) {
          nodes.push(application)
          if (!row.computationTime || row.atSeconds === null || row.atSeconds <= row.computationTime.start) {
            edges.push({ id: `introduction:${row.id}`, source: introduction.id, target: application.id, kind: 'introduction' })
          }
        }
        const evidence = evidenceNodes(row, introduction, application)
        nodes.push(...evidence.nodes)
        edges.push(...evidence.edges)
    }
    return {
      nodes,
      edges,
    }
  }

  if (kind === 'expression') {
    return {
      nodes: graph.nodes.map(node => ({
        id: node.id, cellId: node.cellId, kind: node.kind, label: node.label, subtitle: node.kind,
      })),
      edges: graph.edges.map(edge => ({ ...edge })),
    }
  }

  const nodes = cellNodes(rows)
  const known = new Set(nodes.map(node => node.id))
  const rowIds = new Set(rows.map(row => row.id))
  const edges: ProjectedEdge[] = []
  for (const row of rows) {
    for (const relation of row.relations['supported-by']) {
      const source = applicationNodeId(relation.targetId)
      const sourceId = rowIds.has(relation.targetId) ? source : `record:${relation.targetId}`
      if (!known.has(sourceId)) {
        known.add(sourceId)
        nodes.push({ id: sourceId, kind: relation.kind, label: relation.label, subtitle: relation.kind })
      }
      edges.push({ id: `evidence:${relation.id}`, source: sourceId, target: applicationNodeId(row.id), kind: 'supported' })
    }
    for (const relation of row.relations['challenged-by']) {
      const source = applicationNodeId(relation.targetId)
      const sourceId = rowIds.has(relation.targetId) ? source : `record:${relation.targetId}`
      if (!known.has(sourceId)) {
        known.add(sourceId)
        nodes.push({ id: sourceId, kind: relation.kind, label: relation.label, subtitle: relation.kind })
      }
      edges.push({ id: `evidence:${relation.id}`, source: sourceId, target: applicationNodeId(row.id), kind: 'challenged' })
    }
  }
  return { nodes, edges }
}

export function focusNeighborhood(projection: GraphProjection, selectedId: string | null): GraphProjection {
  if (!selectedId || !projection.nodes.some(node => node.id === selectedId)) return projection
  const ids = new Set([selectedId])
  for (const edge of projection.edges) {
    if (edge.source === selectedId) ids.add(edge.target)
    if (edge.target === selectedId) ids.add(edge.source)
  }
  return {
    nodes: projection.nodes.filter(node => ids.has(node.id)),
    edges: projection.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)),
  }
}

/** Stable lane inventory for a full transformation projection. Passing this
 * to a focused layout prevents the remaining participants from sliding into
 * different columns when their neighbors are hidden. */
export function transformationLaneOrder(projection: GraphProjection): ProjectedLane[] {
  const byId = new Map<string, ProjectedLane>()
  for (const node of projection.nodes) for (const lane of node.lanes ?? [unspecifiedLane]) byId.set(lane.id, lane)
  return [...byId.values()].sort((a, b) => {
    if (a.id === unspecifiedLane.id) return 1
    if (b.id === unspecifiedLane.id) return -1
    if (a.kind === 'artifact' && b.kind !== 'artifact') return 1
    if (b.kind === 'artifact' && a.kind !== 'artifact') return -1
    return a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
  })
}

function layeredLayout(projection: GraphProjection): GraphLayout {
  const byId = new Map(projection.nodes.map(node => [node.id, node]))
  const incoming = new Map(projection.nodes.map(node => [node.id, 0]))
  const outgoing = new Map(projection.nodes.map(node => [node.id, [] as string[]]))
  for (const edge of projection.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1)
    outgoing.get(edge.source)!.push(edge.target)
  }
  const layer = new Map(projection.nodes.map(node => [node.id, 0]))
  const queue = projection.nodes.filter(node => incoming.get(node.id) === 0).map(node => node.id)
  const visited = new Set<string>()
  while (queue.length > 0) {
    const id = queue.shift()!
    visited.add(id)
    for (const target of outgoing.get(id) ?? []) {
      layer.set(target, Math.max(layer.get(target) ?? 0, (layer.get(id) ?? 0) + 1))
      incoming.set(target, (incoming.get(target) ?? 1) - 1)
      if (incoming.get(target) === 0) queue.push(target)
    }
  }
  // Cycles are already diagnosed by the notebook. Keep their nodes visible in
  // a final layer instead of dropping them from the inspector.
  const lastLayer = Math.max(0, ...layer.values())
  for (const node of projection.nodes) if (!visited.has(node.id)) layer.set(node.id, lastLayer + 1)

  const groups = new Map<number, ProjectedNode[]>()
  for (const node of projection.nodes) {
    const depth = layer.get(node.id) ?? 0
    const group = groups.get(depth) ?? []
    group.push(node)
    groups.set(depth, group)
  }
  const nodes: PositionedProjectedNode[] = []
  for (const [depth, group] of [...groups].sort(([a], [b]) => a - b)) {
    group.sort((a, b) => (a.cellId ?? '').localeCompare(b.cellId ?? '') || a.id.localeCompare(b.id))
    group.forEach((node, index) => {
      const width = node.width ?? 164
      const height = node.height ?? 52
      nodes.push({ ...node, width, height, x: 92 + index * 185, y: 48 + depth * 88 })
    })
  }
  const map = new Map(nodes.map(node => [node.id, node]))
  return {
    nodes, map, lanes: [], layers: [],
    width: Math.max(300, ...nodes.map(node => node.x + node.width / 2 + 10)),
    height: Math.max(180, ...nodes.map(node => node.y + node.height / 2 + 22)),
  }
}

export function layoutGraph(
  projection: GraphProjection,
  kind: GraphProjectionKind,
  frozenLanes: readonly ProjectedLane[] = [],
): GraphLayout {
  if (kind !== 'transformations') return layeredLayout(projection)
  const currentLanes = transformationLaneOrder(projection)
  const lanes: ProjectedLane[] = [
    ...frozenLanes,
    ...currentLanes.filter(lane => !frozenLanes.some(frozen => frozen.id === lane.id)),
  ]
  const laneX = new Map(lanes.map((lane, index) => [lane.id, 340 + index * 260]))
  const layerNodes = new Map<string, ProjectedNode[]>()
  for (const node of projection.nodes) {
    const key = node.layerKey ?? 'unanchored'
    const group = layerNodes.get(key) ?? []
    group.push(node)
    layerNodes.set(key, group)
  }
  const orderedLayers = [...layerNodes.entries()].sort(([, left], [, right]) =>
    (left[0]?.layerSort ?? Number.POSITIVE_INFINITY) - (right[0]?.layerSort ?? Number.POSITIVE_INFINITY) ||
    (left[0]?.layerTie ?? Number.POSITIVE_INFINITY) - (right[0]?.layerTie ?? Number.POSITIVE_INFINITY) ||
    (left[0]?.layerKey ?? '').localeCompare(right[0]?.layerKey ?? ''))

  // Topology is only an ordering hint *within* a temporal stratum. It never
  // moves a node to another utterance/time layer, so an anachronistic
  // dependency remains visibly backward instead of being tidied away.
  const topoLayout = layeredLayout(projection)
  const topoIndex = new Map([...topoLayout.nodes]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((node, index) => [node.id, index]))
  const nodes: PositionedProjectedNode[] = []
  const layers: GraphLayout['layers'] = []
  let layerY = 42
  for (const [key, members] of orderedLayers) {
    const byLane = new Map<string, ProjectedNode[]>()
    for (const member of members) {
      const lane = member.laneIds?.[0] ?? unspecifiedLane.id
      const group = byLane.get(lane) ?? []
      group.push(member)
      byLane.set(lane, group)
    }
    for (const group of byLane.values()) group.sort((a, b) =>
      (topoIndex.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (topoIndex.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id))
    const stackHeight = (group: ProjectedNode[]): number => group.reduce((total, node) => total + (node.height ?? 52) + 14, 0)
    const tallestStack = Math.max(66, ...[...byLane.values()].map(stackHeight))
    const height = 44 + tallestStack + 12
    const sample = members[0]!
    layers.push({
      key, label: sample.layerLabel ?? 'Time unspecified',
      ...(sample.layerDetail ? { detail: sample.layerDetail } : {}),
      ...(sample.layerTime !== undefined ? { atSeconds: sample.layerTime } : {}),
      ...(sample.cellId ? { cellId: sample.cellId } : {}),
      y: layerY, height,
    })
    for (const [lane, group] of byLane) {
      let stackY = layerY + 44
      for (const node of group) {
        const nodeLaneIds = node.laneIds ?? [unspecifiedLane.id]
        const xs = nodeLaneIds.map(id => laneX.get(id)).filter((x): x is number => x !== undefined)
        const left = Math.min(...xs)
        const right = Math.max(...xs)
        const width = Math.max(node.width ?? 220, right - left + (node.width ?? 220))
        const nodeHeight = node.height ?? 52
        nodes.push({
          ...node, width, height: nodeHeight,
          x: xs.length > 0 ? (left + right) / 2 : 340, y: stackY + nodeHeight / 2,
        })
        stackY += nodeHeight + 14
      }
    }
    layerY += height
  }
  return {
    nodes,
    map: new Map(nodes.map(node => [node.id, node])),
    lanes: lanes.map(lane => ({ ...lane, x: laneX.get(lane.id)! })),
    layers,
    width: Math.max(520, 230 + lanes.length * 260),
    height: Math.max(190, layerY),
  }
}
