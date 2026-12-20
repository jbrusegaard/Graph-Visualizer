<script setup lang="ts">
import { computed } from 'vue'
import ThemeToggle from './ThemeToggle.vue'
import { useConnectionsStore } from '../stores/connections'

const connections = useConnectionsStore()

const profile = computed(() => connections.activeProfile)
</script>

<template>
  <header class="topbar">
    <div class="brand">
      <svg class="brand-mark" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
        <path class="mark-line" d="M7 19.5 L13 8.5 L21 17" fill="none" stroke-width="1.5" stroke-linecap="round" />
        <circle class="mark-node-a" cx="7" cy="19.5" r="3" />
        <circle class="mark-node-b" cx="13" cy="8.5" r="3" />
        <circle class="mark-node-c" cx="21" cy="17" r="2.5" stroke-width="1.4" />
      </svg>
      <span class="brand-copy">
        <span class="brand-name">gremlin-viewer</span>
        <span class="tagline">a reading desk for graphs</span>
      </span>
    </div>

    <div v-if="profile" class="conn">
      <span class="dot" aria-hidden="true"></span>
      <span class="conn-name">{{ profile.name }}</span>
      <span class="conn-url mono">{{ profile.url }}</span>
      <span class="conn-source mono">source {{ profile.traversalSource || 'g' }}</span>
    </div>

    <div class="topbar-actions">
      <ThemeToggle />
      <button type="button" class="btn disconnect" @click="connections.disconnect()">Disconnect</button>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  height: var(--topbar-h);
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 0 20px;
  background: var(--topbar-bg);
  border-bottom: 1px solid var(--border);
  flex: none;
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  flex: none;
}

.brand-mark {
  flex: none;
}

.mark-line {
  stroke: var(--fg);
}

.mark-node-a {
  fill: var(--accent);
}

.mark-node-b {
  fill: var(--rust);
}

.mark-node-c {
  fill: var(--bg);
  stroke: var(--fg);
}

.brand-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.brand-name {
  font-family: var(--font-serif);
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.025em;
  line-height: 1;
  color: var(--fg);
  white-space: nowrap;
}

.tagline {
  font-family: var(--font-serif);
  font-style: italic;
  font-size: 10.5px;
  line-height: 1.1;
  color: var(--fg-muted);
  white-space: nowrap;
}

.conn {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-left: 18px;
  border-left: 1px solid var(--border);
  color: var(--fg-muted);
  font-size: 11px;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
  flex: none;
}

.conn-name {
  font-weight: 600;
  color: var(--fg);
  white-space: nowrap;
}

.conn-url {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 270px;
  font-size: 10px;
  color: var(--fg-muted);
}

.conn-source {
  color: var(--fg-faint);
  font-size: 9.5px;
  white-space: nowrap;
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
  flex: none;
}

.disconnect {
  padding: 5px 10px;
  border-color: var(--border);
  background: transparent;
  font-size: 11px;
}

.disconnect:hover {
  border-color: var(--fg-muted);
  background: var(--bg-panel);
}

@media (max-width: 1120px) {
  .tagline {
    display: none;
  }
}

@media (max-width: 900px) {
  .conn-source {
    display: none;
  }
}
</style>
