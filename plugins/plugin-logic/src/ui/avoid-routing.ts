import libavoidWasmUrl from 'virtual:libavoid-wasm-url'
import type { dia } from '@joint/core'
import type { RouterService } from '@joint/router-avoid'
import type { GraphLayout, ProjectedEdge } from '../index.js'

export interface RoutePoint {
  x: number
  y: number
}

type RouteAnchor = {
  args?: { dx?: number; dy?: number }
}

type RouteEnd = {
  anchor?: RouteAnchor
  port?: string
}

type RouteAttributes = {
  source?: RouteEnd
  target?: RouteEnd
  vertices: RoutePoint[]
}

export interface AvoidRoutingController {
  route(layout: GraphLayout, edges: readonly ProjectedEdge[]): Promise<Map<string, string>>
  destroy(): void
}

function distinctPoints(points: readonly RoutePoint[]): RoutePoint[] {
  const distinct: RoutePoint[] = []
  for (const point of points) {
    const previous = distinct.at(-1)
    if (!previous || previous.x !== point.x || previous.y !== point.y) distinct.push(point)
  }
  return distinct
}

function pointToward(from: RoutePoint, toward: RoutePoint, distance: number): RoutePoint {
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return { ...from }
  const scale = Math.min(distance, length / 2) / length
  return { x: from.x + dx * scale, y: from.y + dy * scale }
}

/** Convert libavoid's orthogonal route to an SVG path with subtle rounded
 * corners. The route remains orthogonal; rounding only softens each turn. */
export function routeToSvgPath(route: readonly RoutePoint[], cornerRadius = 7): string | null {
  const points = distinctPoints(route)
  if (points.length < 2) return null
  if (points.length === 2) return `M ${points[0]!.x} ${points[0]!.y} L ${points[1]!.x} ${points[1]!.y}`

  const commands = [`M ${points[0]!.x} ${points[0]!.y}`]
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1]!
    const corner = points[index]!
    const next = points[index + 1]!
    const before = pointToward(corner, previous, cornerRadius)
    const after = pointToward(corner, next, cornerRadius)
    commands.push(`L ${before.x} ${before.y}`, `Q ${corner.x} ${corner.y} ${after.x} ${after.y}`)
  }
  const last = points.at(-1)!
  commands.push(`L ${last.x} ${last.y}`)
  return commands.join(' ')
}

function anchoredPoint(
  node: GraphLayout['nodes'][number],
  end: RouteEnd | undefined,
): RoutePoint | null {
  const args = end?.anchor?.args
  if (!args || typeof args.dx !== 'number' || typeof args.dy !== 'number') return null
  const port = end.port
  const base = port === 'top'
    ? { x: node.x, y: node.y - node.height / 2 }
    : port === 'bottom'
      ? { x: node.x, y: node.y + node.height / 2 }
      : port === 'left'
        ? { x: node.x - node.width / 2, y: node.y }
        : port === 'right'
          ? { x: node.x + node.width / 2, y: node.y }
          : { x: node.x, y: node.y }
  return { x: base.x + args.dx, y: base.y + args.dy }
}

function boundaryPoint(
  node: GraphLayout['nodes'][number],
  toward: RoutePoint,
): RoutePoint {
  const dx = toward.x - node.x
  const dy = toward.y - node.y
  if (dx === 0 && dy === 0) return { x: node.x, y: node.y }
  const horizontalScale = dx === 0 ? Number.POSITIVE_INFINITY : (node.width / 2) / Math.abs(dx)
  const verticalScale = dy === 0 ? Number.POSITIVE_INFINITY : (node.height / 2) / Math.abs(dy)
  const scale = Math.min(horizontalScale, verticalScale)
  return { x: node.x + dx * scale, y: node.y + dy * scale }
}

class JointAvoidRoutingController implements AvoidRoutingController {
  private tail: Promise<void> = Promise.resolve()
  private latestRequest = 0
  private destroyed = false

  constructor(
    private readonly graph: dia.Graph,
    private readonly router: RouterService,
    private readonly makeCells: (layout: GraphLayout, edges: readonly ProjectedEdge[]) => dia.Cell[],
  ) {}

  route(layout: GraphLayout, edges: readonly ProjectedEdge[]): Promise<Map<string, string>> {
    const request = ++this.latestRequest
    const task = this.tail.then(async () => {
      if (this.destroyed || request !== this.latestRequest || edges.length === 0) return new Map<string, string>()

      // routeAll() is the documented one-shot API. Reusing one service keeps
      // libavoid's WASM router bounded while resetCells supplies the exact
      // obstacle/connector set for this pass.
      this.graph.resetCells(this.makeCells(layout, edges))
      const result = await this.router.routeAll()
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- both can change while routeAll() is awaited
      if (result.status !== 'done' || this.destroyed || request !== this.latestRequest) return new Map<string, string>()

      const paths = new Map<string, string>()
      for (const edge of edges) {
        const sourceNode = layout.map.get(edge.source)
        const targetNode = layout.map.get(edge.target)
        const cell = this.graph.getCell(edge.id)
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- getCell returns undefined for an unknown id, whatever its type says
        if (!sourceNode || !targetNode || !cell?.isLink()) continue
        const attributes: RouteAttributes = {
          source: cell.source(),
          target: cell.target(),
          vertices: cell.vertices(),
        }
        const sourceAnchor = anchoredPoint(sourceNode, attributes.source)
        const targetAnchor = anchoredPoint(targetNode, attributes.target)
        // A final right-angle fallback has no anchor offsets. Leave that edge
        // to MuMo's built-in path instead of mistaking it for an avoid route.
        if (!sourceAnchor || !targetAnchor) continue
        const source = boundaryPoint(sourceNode, attributes.vertices[0] ?? targetAnchor)
        const target = boundaryPoint(targetNode, attributes.vertices.at(-1) ?? sourceAnchor)
        const path = routeToSvgPath([source, ...attributes.vertices, target])
        if (path) paths.set(edge.id, path)
      }
      return paths
    })
    this.tail = task.then(() => undefined, () => undefined)
    return task
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.latestRequest += 1
    this.router.destroy()
  }
}

/** Create one reusable libavoid service for a mounted transformation graph.
 * JointJS remains headless: MuMo still renders and owns all visible content. */
export async function createAvoidRoutingController(): Promise<AvoidRoutingController> {
  const [{ dia }, { initAvoidRouter }] = await Promise.all([
    import('@joint/core'),
    import('@joint/router-avoid'),
  ])
  const graph = new dia.Graph()
  const router = await initAvoidRouter(graph, {
    libavoidFilePath: libavoidWasmUrl,
    shapeBufferDistance: 11,
    idealNudgingDistance: 9,
  })
  const makeCells = (layout: GraphLayout, edges: readonly ProjectedEdge[]): dia.Cell[] => [
    ...layout.nodes.map(node => new dia.Element({
      type: 'mumo.RouterNode',
      id: node.id,
      position: { x: node.x - node.width / 2, y: node.y - node.height / 2 },
      size: { width: node.width, height: node.height },
      ports: {
        groups: {
          top: { position: { name: 'top' } },
          bottom: { position: { name: 'bottom' } },
          left: { position: { name: 'left' } },
          right: { position: { name: 'right' } },
        },
        items: ['top', 'bottom', 'left', 'right'].map(id => ({ id, group: id })),
      },
    })),
    ...edges.map(edge => {
      const sourceNode = layout.map.get(edge.source)
      const targetNode = layout.map.get(edge.target)
      const horizontal = !!sourceNode && !!targetNode &&
        sourceNode.layerKey === targetNode.layerKey && Math.abs(targetNode.x - sourceNode.x) > 20
      const leftToRight = !!sourceNode && !!targetNode && targetNode.x > sourceNode.x
      const sourcePort = horizontal ? (leftToRight ? 'right' : 'left') : 'bottom'
      const targetPort = horizontal ? (leftToRight ? 'left' : 'right') : 'top'
      return new dia.Link({
        type: 'mumo.RouterEdge',
        id: edge.id,
        source: { id: edge.source, port: sourcePort },
        target: { id: edge.target, port: targetPort },
      })
    }),
  ]
  return new JointAvoidRoutingController(graph, router, makeCells)
}
