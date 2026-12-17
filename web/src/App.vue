<script setup lang="ts">
import { ref, watch } from 'vue'
import { useConnectionsStore } from './stores/connections'
import { useSchemaStore } from './stores/schema'
import ConnectionScreen from './components/ConnectionScreen.vue'
import Workspace from './components/Workspace.vue'

const connections = useConnectionsStore()
const schema = useSchemaStore()
const activeTab = ref<'explore' | 'console'>('explore')

watch(
  () => connections.status,
  (status) => {
    if (status === 'connected' && connections.activeId) {
      activeTab.value = 'explore'
      void schema.load(connections.activeId)
    } else if (status !== 'connected') {
      schema.reset()
    }
  },
)
</script>

<template>
  <ConnectionScreen v-if="connections.status !== 'connected'" />
  <Workspace v-else v-model:tab="activeTab" />
</template>
