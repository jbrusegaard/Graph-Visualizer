<script setup lang="ts">
import { useConnectionsStore } from '../stores/connections'
import { useSchemaStore } from '../stores/schema'

const connections = useConnectionsStore()
const schema = useSchemaStore()

function isSelected(kind: 'vertex' | 'edge', label: string): boolean {
  return schema.selected?.kind === kind && schema.selected?.label === label
}

function formatCount(count: number | null): string {
  return count === null ? '—' : count.toLocaleString()
}

async function refresh() {
  if (connections.activeId) {
    await schema.refresh(connections.activeId)
  }
}
</script>

<template>
  <aside class="sidebar">
    <div class="sidebar-head">
      <span class="sidebar-title">Schema</span>
      <button
        type="button"
        class="btn refresh"
        :disabled="schema.loading"
        title="Reload labels and counts"
        @click="refresh"
      >
        {{ schema.loading ? 'Loading…' : 'Refresh' }}
      </button>
    </div>
    <p class="caption hint pad">Click a label to run its query.</p>
    <p v-if="schema.error" class="error pad" role="alert">{{ schema.error }}</p>
    <p v-else-if="schema.loading && !schema.schema" class="hint pad">Loading schema…</p>
    <template v-else-if="schema.schema">
      <section class="group">
        <h2 class="group-title">Vertices</h2>
        <p v-if="!schema.schema.vertexLabels.length" class="hint pad">None</p>
        <ul class="label-list">
          <li v-for="lc in schema.schema.vertexLabels" :key="'v-' + lc.label">
            <button
              type="button"
              class="label-row"
              :class="{ active: isSelected('vertex', lc.label) }"
              @click="schema.select('vertex', lc.label)"
            >
              <span class="label-name mono">{{ lc.label }}</span>
              <span class="label-count mono">{{ formatCount(lc.count) }}</span>
            </button>
          </li>
        </ul>
      </section>
      <section class="group">
        <h2 class="group-title">Edges</h2>
        <p v-if="!schema.schema.edgeLabels.length" class="hint pad">None</p>
        <ul class="label-list">
          <li v-for="lc in schema.schema.edgeLabels" :key="'e-' + lc.label">
            <button
              type="button"
              class="label-row"
              :class="{ active: isSelected('edge', lc.label) }"
              @click="schema.select('edge', lc.label)"
            >
              <span class="label-name mono">{{ lc.label }}</span>
              <span class="label-count mono">{{ formatCount(lc.count) }}</span>
            </button>
          </li>
        </ul>
      </section>
      <ul v-if="schema.schema.warnings?.length" class="warnings">
        <li v-for="(w, i) in schema.schema.warnings" :key="i">{{ w }}</li>
      </ul>
    </template>
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--sidebar-w);
  flex: none;
  background: var(--bg-panel);
  border-right: 1px solid var(--border);
  overflow-y: auto;
  padding-bottom: var(--space-4);
}

.sidebar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border);
}

.sidebar-title {
  font-weight: 600;
  font-size: var(--text-sm);
}

.refresh {
  padding: 2px 8px;
  font-size: var(--text-xs);
}

.pad {
  padding: var(--space-2) var(--space-3);
}

.caption {
  padding-bottom: 0;
  font-size: var(--text-xs);
}

.group {
  margin-top: var(--space-3);
}

.group-title {
  padding: 0 var(--space-3);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--fg-muted);
  margin-bottom: var(--space-1);
}

.label-list {
  list-style: none;
  margin: 0;
  padding: 0 var(--space-1);
}

.label-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 4px var(--space-2);
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.label-row:hover {
  background: var(--bg-subtle);
}

.label-row.active {
  background: var(--accent-soft);
  box-shadow: inset 2px 0 0 var(--accent);
}

.label-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.label-count {
  color: var(--fg-muted);
  font-variant-numeric: tabular-nums;
  flex: none;
}

.warnings {
  margin: var(--space-3) var(--space-3) 0;
  padding-left: var(--space-4);
  color: var(--warn);
  font-size: var(--text-xs);
}
</style>
