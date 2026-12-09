<script lang="ts">
  // The Entities tab: the panel over the plugin's live state.
  import type { ID } from '@mumo/core'
  import EntitiesPanel from './EntitiesPanel.svelte'
  import type { LogicState } from './plugin.svelte.js'

  const { state: logic, onNavigateAnnotation, onManage }: {
    state: LogicState
    onNavigateAnnotation: (id: ID, atSeconds?: number) => void
    onManage: (entityId: ID | null) => void
  } = $props()
</script>

<EntitiesPanel views={logic.entityViews} playhead={logic.playhead} {onNavigateAnnotation} {onManage} />
