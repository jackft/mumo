<script lang="ts">
  import { onDestroy } from 'svelte'
  import type { ID } from '@mumo/core'
  import type { LogicRow } from '../index.js'
  import { createAvoidRoutingController, type AvoidRoutingController } from './avoid-routing.js'
  import {
    focusNeighborhood, isForwardTransformationEdge, layoutGraph, projectGraph, transformationLaneOrder,
    type ProjectedEdge, type ProjectedNode,
  } from '../index.js'

  const {
    dependencies, rows, onSelectCell, onNavigateTime, onNavigateAnnotation,
  }: {
    /** resolution.dependenciesByCellId — which cells each cell draws on. */
    dependencies: ReadonlyMap<string, readonly string[]>
    rows: LogicRow[]
    onSelectCell: (id: ID) => void
    onNavigateTime: (atSeconds: number) => void
    onNavigateAnnotation: (id: ID, atSeconds?: number) => void
  } = $props()

  let focused = $state(false)
  let selectedNodeId = $state<string | null>(null)
  /** Same derived status the notebook badges show (in common ground /
   *  contested), applied to claim nodes only — evidence/action/ack nodes
   *  keep neutral strokes so status reads as a property of claims, not of
   *  their support. (The 'grounded' EDGE kind below is different: it marks
   *  the grounding ACT — the acknowledge edge — per-act, not per-claim.) */
  const statusByCellId = $derived(new Map(rows.map(row => [
    row.id,
    row.hasStandingChallenge ? 'contested' as const
      : row.inCommonGround ? 'grounded' as const : null,
  ])))
  const claimStatus = (node: ProjectedNode): 'grounded' | 'contested' | null =>
    (node.kind === 'introduction' || node.kind === 'application') && node.cellId
      ? statusByCellId.get(node.cellId) ?? null
      : null
  const fullProjection = $derived(projectGraph(dependencies, rows))
  const projection = $derived(focused ? focusNeighborhood(fullProjection, selectedNodeId) : fullProjection)
  const frozenLanes = $derived(transformationLaneOrder(fullProjection))
  const positioned = $derived(layoutGraph(projection, frozenLanes))
  const visibleEdges = $derived(projection.edges.filter(edge =>
    isForwardTransformationEdge(edge, positioned) &&
    positioned.map.has(edge.source) && positioned.map.has(edge.target)))
  let routedPaths = $state(new Map<string, string>())
  let routeGeneration = 0
  let reportedRouterFailure = false
  let routerControllerPromise: Promise<AvoidRoutingController> | null = null

  function routerController(): Promise<AvoidRoutingController> {
    if (!routerControllerPromise) {
      routerControllerPromise = createAvoidRoutingController().catch(error => {
        routerControllerPromise = null
        throw error
      })
    }
    return routerControllerPromise
  }

  onDestroy(() => {
    routeGeneration += 1
    const pending = routerControllerPromise
    routerControllerPromise = null
    void pending?.then(controller => controller.destroy()).catch(() => undefined)
  })

  $effect(() => {
    const layout = positioned
    const edges = visibleEdges
    const generation = ++routeGeneration
    routedPaths = new Map()
    if (edges.length === 0) return
    void routerController().then(controller => controller.route(layout, edges)).then(paths => {
      if (generation === routeGeneration) routedPaths = paths
    }).catch(error => {
      if (!reportedRouterFailure) {
        reportedRouterFailure = true
        console.warn('Obstacle-avoiding graph routing unavailable; using built-in routes.', error)
      }
    })
    return () => {
      if (generation === routeGeneration) routeGeneration += 1
    }
  })

  function selectNode(node: ProjectedNode): void {
    selectedNodeId = node.id
    if (node.navigate?.type === 'anchor' && node.cellId) onSelectCell(node.cellId)
    else if (node.navigate?.type === 'computation' && node.navigate.atSeconds !== undefined) onNavigateTime(node.navigate.atSeconds)
    else if ((node.navigate?.type === 'annotation' || node.navigate?.type === 'action') && node.navigate.id) {
      onNavigateAnnotation(node.navigate.id, node.navigate.atSeconds)
    }
  }

  function fallbackEdgePath(edge: ProjectedEdge): string | null {
    const source = positioned.map.get(edge.source)
    const target = positioned.map.get(edge.target)
    if (!source || !target) return null
    if (!isForwardTransformationEdge(edge, positioned)) return null
    const outgoing = visibleEdges
      .filter(candidate => candidate.source === edge.source)
      .sort((left, right) =>
        (positioned.map.get(left.target)?.x ?? 0) - (positioned.map.get(right.target)?.x ?? 0) ||
        left.id.localeCompare(right.id))
    const incoming = visibleEdges
      .filter(candidate => candidate.target === edge.target)
      .sort((left, right) =>
        (positioned.map.get(left.source)?.x ?? 0) - (positioned.map.get(right.source)?.x ?? 0) ||
        left.id.localeCompare(right.id))
    const portOffset = (connections: ProjectedEdge[], width: number): number => {
      if (connections.length < 2) return 0
      const index = connections.findIndex(candidate => candidate.id === edge.id)
      const span = Math.min(width - 28, 18 * (connections.length - 1))
      return -span / 2 + index * span / (connections.length - 1)
    }
    // Evidence and introductions that occur in the same temporal row should
    // read across the swimlanes, not loop down into the rows below them.
    if (source.layerKey && source.layerKey === target.layerKey && Math.abs(target.x - source.x) > 20) {
      const leftToRight = target.x > source.x
      const sourceX = source.x + (leftToRight ? source.width / 2 : -source.width / 2)
      const targetX = target.x + (leftToRight ? -target.width / 2 : target.width / 2)
      const sameRowOutgoing = outgoing.filter(candidate => positioned.map.get(candidate.target)?.layerKey === source.layerKey)
      const sameRowIncoming = incoming.filter(candidate => positioned.map.get(candidate.source)?.layerKey === target.layerKey)
      const sourceY = source.y + portOffset(sameRowOutgoing, source.height)
      const targetY = target.y + portOffset(sameRowIncoming, target.height)
      const middleX = (sourceX + targetX) / 2
      return `M ${sourceX} ${sourceY} C ${middleX} ${sourceY}, ${middleX} ${targetY}, ${targetX} ${targetY}`
    }
    const downward = target.y >= source.y
    const sourceX = source.x + portOffset(outgoing, source.width)
    const targetX = target.x + portOffset(incoming, target.width)
    const sourceY = source.y + (downward ? source.height / 2 : -source.height / 2)
    const targetY = target.y + (downward ? -target.height / 2 : target.height / 2)
    const middle = (sourceY + targetY) / 2
    return `M ${sourceX} ${sourceY} C ${sourceX} ${middle}, ${targetX} ${middle}, ${targetX} ${targetY}`
  }

  function navigateLayerTime(event: MouseEvent, atSeconds: number, anchoredCellId?: string): void {
    event.preventDefault()
    if (event instanceof MouseEvent && window.getSelection()?.toString()) return
    if (anchoredCellId) onSelectCell(anchoredCellId)
    else onNavigateTime(atSeconds)
  }
</script>

<div class="graph-controls">
  <strong>Transformations</strong>
  <label class="focus-toggle" title="Show the selected node and its direct predecessors and successors">
    <input type="checkbox" bind:checked={focused} disabled={!selectedNodeId} /> Focused neighborhood
  </label>
</div>

<div class="graph-wrap">
  {#if projection.nodes.length === 0}
    <p class="empty">No transformations to show yet.</p>
  {:else}
    <div class="graph-canvas" style={`width:${positioned.width}px`}>
      {#if positioned.lanes.length > 0}
        <div class="lane-headers" style={`width:${positioned.width}px`}>
          {#each positioned.lanes as lane (lane.id)}
            <span class:artifact-lane={lane.kind === 'artifact'} style={`left:${lane.x - 130}px`}>
              <strong>{lane.label}</strong>
              {#if lane.subtitle}<small>{lane.subtitle}</small>{/if}
            </span>
          {/each}
        </div>
      {/if}
      <svg width={positioned.width} height={positioned.height} aria-label="Transformation graph">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z"></path>
        </marker>
      </defs>

      {#each positioned.layers as layer, index (layer.key)}
        <g class="time-layer">
          <title>{layer.label}{layer.detail ? ` · ${layer.detail}` : ''}</title>
          <rect class:alternate={index % 2 === 1} x="0" y={layer.y} width={positioned.width} height={layer.height}></rect>
          <foreignObject class="layer-card-object" x="8" y={layer.y + 7} width="197" height={Math.max(42, layer.height - 14)}>
            {#if layer.atSeconds !== undefined}
              <button
                type="button" class="layer-card"
                aria-label={`Go to ${layer.label}${layer.detail ? `, ${layer.detail}` : ''}`}
                onclick={(event) => navigateLayerTime(event, layer.atSeconds!, layer.key.startsWith('transcript:') ? layer.cellId : undefined)}
              >
                <span class="layer-label">{layer.label}</span>
                {#if layer.detail}<span class="layer-detail">{layer.detail}</span>{/if}
              </button>
            {:else}
              <div class="layer-card static">
                <span class="layer-label">{layer.label}</span>
                {#if layer.detail}<span class="layer-detail">{layer.detail}</span>{/if}
              </div>
            {/if}
          </foreignObject>
        </g>
      {/each}

      {#each positioned.lanes as lane (lane.id)}
        <rect
          class="lane-column" class:artifact-column={lane.kind === 'artifact'}
          x={lane.x - 130} y="0" width="260" height={positioned.height}
        ></rect>
      {/each}

      {#each projection.edges as edge (edge.id)}
        {@const path = routedPaths.get(edge.id) ?? fallbackEdgePath(edge)}
        {#if path}
          <path class="edge-halo" d={path}></path>
          <path
            class:data={edge.kind === 'data'} class:result={edge.kind === 'result'}
            class:supported={edge.kind === 'supported'} class:challenged={edge.kind === 'challenged'}
            class:grounded={edge.kind === 'grounded'}
            d={path} marker-end="url(#arrow)"
          ></path>
        {/if}
      {/each}

      {#each positioned.nodes as node (node.id)}
        <g
          class="node"
          class:selected={selectedNodeId === node.id}
          class:grounded={claimStatus(node) === 'grounded'}
          class:contested={claimStatus(node) === 'contested'}
          class:acknowledge={node.kind === 'acknowledge'}
          role="button" tabindex="0"
          onclick={() => selectNode(node)}
          onkeydown={(event) => (event.key === 'Enter' || event.key === ' ') && selectNode(node)}
          transform={`translate(${node.x - node.width / 2}, ${node.y - node.height / 2})`}
        >
          <title>{node.label}{node.subtitle ? ` · ${node.subtitle}` : ''}{node.detail ? ` · ${node.detail}` : ''}</title>
          <rect width={node.width} height={node.height}></rect>
          <foreignObject width={node.width} height={node.height}>
            <div class="node-content">
              <div class="node-value">{node.label}</div>
              <div class="node-name">{node.subtitle || node.kind}</div>
              {#if node.detail}<div class="node-rule">{node.detail}</div>{/if}
            </div>
          </foreignObject>
        </g>
      {/each}
      </svg>
    </div>
  {/if}
</div>
{#if focused && !selectedNodeId}
  <p class="focus-help">Select a node before focusing its neighborhood.</p>
{/if}

<style>
  .graph-controls { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; font-size: var(--font-2xs); }
  .graph-controls strong { font-weight: 600; color: var(--color-text-1); }
  .focus-toggle { color: var(--color-text-2); }
  .graph-wrap { flex: 1; min-height: 0; overflow: auto; background: var(--color-bg-0); border: 1px solid var(--color-border); }
  .graph-canvas { position: relative; min-width: 100%; }
  .lane-headers { position: sticky; top: 0; z-index: 4; height: 29px; background: var(--color-bg-0); border-bottom: 1px solid var(--color-border); }
  .lane-headers span {
    box-sizing: border-box; position: absolute; top: 0; width: 260px; height: 29px; padding-top: 4px;
    border-left: 1px solid var(--color-border); border-right: 1px solid var(--color-border);
    white-space: nowrap; text-align: center; font: 10px system-ui, sans-serif; color: var(--color-text-1);
  }
  .lane-headers strong, .lane-headers small { display: block; }
  .lane-headers small { color: var(--color-text-2); font-size: 8.5px; font-weight: 400; }
  .focus-help { flex-shrink: 0; margin: 4px 0 0; color: var(--color-text-2); font-size: var(--font-2xs); }
  svg { display: block; }
  path { fill: none; stroke: var(--color-text-2); stroke-width: 1.2; opacity: .9; }
  path.result { stroke-width: 1.8; }
  path.supported { stroke-width: 1.5; }
  path.challenged { stroke-width: 1.5; }
  path.grounded { stroke: var(--color-active-dark); stroke-width: 1.5; stroke-dasharray: 4 3; }
  path.edge-halo { stroke: var(--color-bg-0); stroke-width: 5; opacity: 1; }
  marker path { fill: var(--color-text-2); stroke: none; }
  .lane-column { fill: none; stroke: var(--color-border); stroke-width: 1; pointer-events: none; }
  .lane-column.artifact-column { stroke: var(--color-border-strong); }
  .time-layer rect { fill: var(--color-bg-0); stroke: var(--color-border); stroke-width: .6; }
  .time-layer rect.alternate { fill: var(--color-bg-2); }
  .layer-card-object { overflow: visible; pointer-events: auto; }
  .layer-card {
    box-sizing: border-box; display: flex; width: 100%; min-height: 100%; flex-direction: column; gap: 5px;
    padding: 7px 9px; border: 1px solid var(--color-text-3); border-radius: 0;
    background: var(--color-bg-0); color: var(--color-text-1); text-align: left; cursor: pointer;
  }
  button.layer-card:hover { border-color: var(--color-primary); }
  button.layer-card:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
  .layer-card.static { cursor: default; }
  .layer-label { font: 600 9.5px var(--font-logic); }
  .layer-detail { font: 500 11px/1.35 var(--font-dialogue); color: var(--color-text-2); overflow-wrap: anywhere; }
  .node { cursor: pointer; }
  .node rect { fill: var(--color-bg-0); stroke: var(--color-text-3); stroke-width: 1.3; }
  /* Claim grounding status — same palette as the notebook's cell-head
     badges; declared before .selected so selection still wins. */
  .node.grounded rect { stroke: var(--color-active-dark); }
  .node.contested rect { stroke: var(--color-danger); }
  /* The acknowledgment itself: a lighter, dashed card — a grounding act,
     not another claim. */
  .node.acknowledge rect { stroke: var(--color-active-dark); stroke-dasharray: 4 3; }
  .node.selected rect { stroke: var(--color-primary); stroke-width: 2.5; }
  .node-content { box-sizing: border-box; height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 3px; padding: 8px 10px; text-align: center; overflow: visible; color: var(--color-text-1); }
  .node-value { font: 700 11px var(--font-logic); overflow-wrap: anywhere; }
  .node-name { font: 9px system-ui, sans-serif; color: var(--color-text-2); }
  .node-rule { padding-top: 3px; border-top: 1px solid var(--color-border); font: 500 10px/1.3 var(--font-logic); color: var(--color-text-1); overflow-wrap: anywhere; white-space: normal; user-select: text; cursor: text; }
  .empty { padding: 10px; color: var(--color-text-muted); }
</style>
