<script setup lang="ts">
import { watch } from 'vue'
import TopBar from './TopBar.vue'
import SchemaSidebar from './SchemaSidebar.vue'
import QueryBar from './QueryBar.vue'
import ResultArea from './ResultArea.vue'
import { useConnectionsStore } from '../stores/connections'
import { useSchemaStore } from '../stores/schema'
import { useWorkspaceStore } from '../stores/workspace'

const connections = useConnectionsStore()
const schema = useSchemaStore()
const workspace = useWorkspaceStore()

watch(
  () => schema.selected,
  (sel) => {
    if (sel && connections.activeId) {
      void workspace.runLabel(
        connections.activeId,
        sel.kind,
        sel.label,
        connections.activeProfile?.traversalSource || 'g',
      )
    }
  },
)
</script>

<template>
  <div class="workspace">
    <TopBar />
    <div class="workspace-body">
      <SchemaSidebar />
      <main class="workspace-main">
        <QueryBar />
        <ResultArea />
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
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.workspace-main :deep(.query-bar) {
  flex: none;
}
</style>
