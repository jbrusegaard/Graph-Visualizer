<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { closeConnectionOnUnload } from './api/client'
import { useConnectionsStore } from './stores/connections'
import { useSchemaStore } from './stores/schema'
import { useWorkspaceStore } from './stores/workspace'
import ConnectionScreen from './components/ConnectionScreen.vue'
import Workspace from './components/Workspace.vue'

const connections = useConnectionsStore()
const schema = useSchemaStore()
const workspace = useWorkspaceStore()

function onPageHide() {
  if (connections.activeId) {
    closeConnectionOnUnload(connections.activeId)
  }
}

onMounted(() => {
  window.addEventListener('pagehide', onPageHide)
})

onBeforeUnmount(() => {
  window.removeEventListener('pagehide', onPageHide)
})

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
