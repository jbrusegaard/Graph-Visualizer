<script setup lang="ts">
import { watch } from 'vue'
import TopBar from './TopBar.vue'
import SchemaSidebar from './SchemaSidebar.vue'
import ExploreView from './ExploreView.vue'
import ConsoleView from './ConsoleView.vue'
import { useConnectionsStore } from '../stores/connections'
import { useSchemaStore } from '../stores/schema'
import { useBrowseStore } from '../stores/browse'
import { useGraphStore } from '../stores/graph'

const tab = defineModel<'explore' | 'console'>('tab', { required: true })

const connections = useConnectionsStore()
const schema = useSchemaStore()
const browse = useBrowseStore()
const graph = useGraphStore()

// Sidebar selection must load the label even while the Console tab is active
// (ExploreView is unmounted then), so the reaction lives on the always-mounted workspace.
watch(
  () => schema.selected,
  (sel) => {
    if (sel && connections.activeId) {
      graph.reset()
      void browse.selectLabel(connections.activeId, sel.kind, sel.label)
    }
  },
)
</script>

<template>
  <div class="workspace">
    <TopBar v-model:tab="tab" />
    <div class="workspace-body">
      <SchemaSidebar />
      <main class="workspace-main">
        <ExploreView v-if="tab === 'explore'" />
        <ConsoleView v-else />
      </main>
    </div>
  </div>
</template>

<style scoped>
.workspace {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.workspace-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.workspace-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.placeholder {
  padding: var(--space-5);
}

.placeholder h2 {
  font-size: var(--text-lg);
  margin-bottom: var(--space-1);
}
</style>
