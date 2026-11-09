// Adapter: plugin StateLanes → ordinary timeline lanes/bars.
//
// Deliberately no new Lane/BarItem variants: a derived state lane is an
// 'annotation' lane whose bars are locked (derived state is output — you drag
// the events, not the segments). Bar.nodeId carries the causing event's
// annotation id, so existing click-to-select works unchanged.

import type { Lane, BarItem } from '@mumo/timeline'
import type { StateLane } from '@mumo/plugin-api'

export const PLUGIN_LANE_PREFIX = 'plugin:'

export function pluginLanesToTimeline(stateLanes: StateLane[]): { lanes: Lane[]; bars: BarItem[] } {
  const lanes: Lane[] = []
  const bars: BarItem[] = []
  for (const sl of stateLanes) {
    const laneId = PLUGIN_LANE_PREFIX + sl.id
    lanes.push({ id: laneId, label: sl.label, type: 'annotation', participant: '' })
    sl.segments.forEach((seg, i) => {
      bars.push({
        id: `${laneId}:${i}`,
        nodeId: seg.causeAnnId ?? `${laneId}:${i}`,
        start: seg.start,
        end: seg.end,
        label: seg.label,
        laneId,
        type: 'annotation',
        locked: true,
        ...(seg.color !== undefined ? { color: seg.color } : {}),
      })
    })
  }
  return { lanes, bars }
}
