<script setup lang="ts">
import { watch } from 'vue'
import { useConnectionsStore } from './stores/connections'
import { useSchemaStore } from './stores/schema'
import { useWorkspaceStore } from './stores/workspace'
import ConnectionScreen from './components/ConnectionScreen.vue'
import Workspace from './components/Workspace.vue'

const connections = useConnectionsStore()
const schema = useSchemaStore()
const workspace = useWorkspaceStore()

watch(
  () => connections.status,
  (status) => {
    if (status === 'connected' && connections.activeId) {
      workspace.reset()
      void schema.load(connections.activeId)
    } else if (status !== 'connected') {
      schema.reset()
      workspace.reset()
    }
  },
)
</script>

<template>
  <ConnectionScreen v-if="connections.status !== 'connected'" />
  <Workspace v-else />
</template>
