<script setup lang="ts">
import { computed } from 'vue'
import { useConnectionsStore } from '../stores/connections'

const tab = defineModel<'explore' | 'console'>('tab', { required: true })
const connections = useConnectionsStore()

const profile = computed(() => connections.activeProfile)
</script>

<template>
  <header class="topbar">
    <div class="brand mono">gremlin-viewer</div>
    <div class="conn" v-if="profile">
      <span class="dot" aria-hidden="true"></span>
      <span class="conn-url mono">{{ profile.url }}</span>
      <span class="conn-source mono">source {{ profile.traversalSource || 'g' }}</span>
    </div>
    <nav class="tabs" aria-label="Workspace views">
      <button
        type="button"
        class="tab"
        :class="{ active: tab === 'explore' }"
        :aria-pressed="tab === 'explore'"
        @click="tab = 'explore'"
      >
        Explore
      </button>
      <button
        type="button"
        class="tab"
        :class="{ active: tab === 'console' }"
        :aria-pressed="tab === 'console'"
        @click="tab = 'console'"
      >
        Console
      </button>
    </nav>
    <button type="button" class="btn disconnect" @click="connections.disconnect()">Disconnect</button>
  </header>
</template>

<style scoped>
.topbar {
  height: var(--topbar-h);
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: 0 var(--space-3);
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border);
}

.brand {
  font-weight: 600;
  font-size: var(--text-md);
  letter-spacing: -0.02em;
}

.conn {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  color: var(--fg-muted);
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  flex: none;
}

.conn-url {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
}

.conn-source {
  color: var(--fg-faint);
}

.tabs {
  display: flex;
  gap: 2px;
  margin-left: auto;
}

.tab {
  border: 1px solid transparent;
  background: transparent;
  padding: 4px 10px;
  border-radius: var(--radius);
  cursor: pointer;
  font-size: var(--text-sm);
  color: var(--fg-muted);
}

.tab.active {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--fg);
  font-weight: 600;
}

.disconnect {
  font-size: var(--text-sm);
}
</style>
