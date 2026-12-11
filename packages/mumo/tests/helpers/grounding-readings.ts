// The app's derived grounding readings for a document, in the shape pymumo's
// test suite re-derives independently (pymumo/tests/test_symbolic.py). The
// two implementations must agree on every act and every measure.

import type { ID } from '@mumo/core'
import type { LogicModel } from '@mumo/plugin-logic'

export function groundingReadings(model: LogicModel): unknown {
  const nameOf = (cellId: ID | undefined) => model.rows.find(row => row.id === cellId)?.name ?? null
  return JSON.parse(JSON.stringify({
    quorum: model.quorumRequired,
    acts: model.rows.flatMap(row => row.acts.map(act => ({
      cell: row.name, act_id: act.annId, participant: act.participantLabel, act: act.act, stance: act.stance,
      computed: act.computed, mode: act.mode, phase: act.phase, at_s: act.atSeconds,
      replaces: nameOf(act.replaces?.cellId), replaced_by: nameOf(act.replacedBy?.cellId),
    }))),
    measures: model.rows.filter(row => row.acts.length > 0).map(row => ({
      cell: row.name, state: row.groundingState, in_common_ground: row.inCommonGround,
      introduced_by: row.grounding.introducedBy, introduced_at: row.grounding.introducedAt,
      grounded_at: row.grounding.groundedAt, latency_s: row.grounding.latencySeconds,
      uptake_mode: row.grounding.uptakeMode, disputed_at: row.grounding.disputedAt,
      repaired_at: row.grounding.repairedAt, dropped_at: row.grounding.droppedAt,
      replaced_by: row.grounding.replacedBy, replaced_at: row.grounding.replacedAt,
      trouble_count: row.grounding.troubleCount, trouble_at: row.grounding.troubleAt, trouble_s: row.grounding.troubleSeconds,
    })),
  })) as unknown
}
