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
  <aside class="sidebar" aria-label="Schema">
    <div class="sidebar-head">
      <span class="sidebar-title">Schema</span>
      <button
        type="button"
        class="refresh"
        :disabled="schema.loading"
        title="Reload labels and counts"
        @click="refresh"
      >
        {{ schema.loading ? 'Loading…' : 'Refresh' }}
      </button>
    </div>
    <p class="caption hint">Click a label to run its query.</p>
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
  background: var(--bg);
  border-right: 1px solid var(--border);
  overflow-y: auto;
  padding: 20px 16px 20px;
}

.sidebar-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 0 2px 8px;
}

.sidebar-title {
  font-family: var(--font-sans);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--fg-muted);
}

.refresh {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font-family: var(--font-sans);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
}

.refresh:hover:not(:disabled) {
  color: var(--rust);
}

.refresh:disabled {
  opacity: 0.5;
  cursor: default;
}

.pad {
  padding: 6px 2px;
}

.caption {
  padding: 0 2px 15px;
  font-family: var(--font-serif);
  font-size: 12px;
  font-style: italic;
  line-height: 1.4;
}

.group {
  margin-top: 18px;
  padding-top: 13px;
  border-top: 1px solid var(--border);
}

.group-title {
  margin: 0 0 7px;
  padding: 0 2px;
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--fg-muted);
}

.label-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.label-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 6px 3px;
  border: 0;
  border-bottom: 1px dotted var(--border);
  border-radius: 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background-color 120ms ease, color 120ms ease, padding-left 120ms ease;
}

.label-list li:last-child .label-row {
  border-bottom: 0;
}

.label-row:hover {
  padding-left: 6px;
  background: var(--bg-panel);
  color: var(--fg);
}

.label-row.active {
  padding-left: 7px;
  background: var(--bg-panel);
  box-shadow: inset 2px 0 0 var(--rust);
  border-radius: 0 3px 3px 0;
}

.label-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  color: var(--fg);
}

.label-count {
  color: var(--fg-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  flex: none;
}

.warnings {
  margin: var(--space-3) 2px 0;
  padding-left: var(--space-4);
  color: var(--warn);
  font-size: var(--text-xs);
}
</style>
