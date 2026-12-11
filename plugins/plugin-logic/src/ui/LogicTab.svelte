<script lang="ts">
  // The Logic tab: the panel over the plugin's live state.
  import LogicPanel from './LogicPanel.svelte'
  import type { LogicActions } from '../types.js'
  import type { LogicState } from './plugin.svelte.js'

  const { state: logic, actions }: { state: LogicState; actions: LogicActions } = $props()
</script>

<LogicPanel
  rows={logic.model.rows}
  policyNote={logic.model.policyNote}
  autoFocusCellId={logic.autoFocusCellId}
  cellFillMode={logic.fill}
  dependencies={logic.model.resolution.dependenciesByCellId}
  relationTargets={logic.model.relationTargets}
  {actions}
/>
