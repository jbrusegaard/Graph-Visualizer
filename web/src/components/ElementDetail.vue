<script setup lang="ts">
import { computed } from 'vue'
import ValueView from './ValueView.vue'
import { displayName } from '../display'
import { idKey } from '../id'
import type { EdgeWithNeighbor, ElementDetail, GremlinID } from '../api/types'

const props = defineProps<{ detail: ElementDetail | null; loading: boolean }>()

const emit = defineEmits<{ (e: 'navigate', payload: { kind: 'vertex' | 'edge'; id: GremlinID }): void }>()

const vertex = computed(() => (props.detail?.kind === 'vertex' ? (props.detail.vertex ?? null) : null))
const edge = computed(() => (props.detail?.kind === 'edge' ? (props.detail.edge ?? null) : null))

function groupEdges(edges: EdgeWithNeighbor[]): { label: string; edges: EdgeWithNeighbor[] }[] {
  const groups = new Map<string, EdgeWithNeighbor[]>()
  for (const e of edges) {
    const list = groups.get(e.edge.label) ?? []
    list.push(e)
    groups.set(e.edge.label, list)
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, list]) => ({ label, edges: list }))
}
</script>

<template>
  <aside class="detail">
    <p v-if="loading" class="hint">Loading…</p>
    <p v-else-if="!detail" class="hint empty">
      Select an element to see its properties and relationships.
    </p>
    <template v-else-if="vertex">
      <header class="detail-head">
        <span class="detail-label">{{ vertex.vertex.label }}</span>
        <span class="detail-id mono">{{ vertex.vertex.id.value }}</span>
      </header>
      <section class="detail-section">
        <h3>Properties</h3>
        <p v-if="!Object.keys(vertex.vertex.props).length" class="hint">No properties</p>
        <dl v-else class="props">
          <template v-for="(vals, key) in vertex.vertex.props" :key="key">
            <dt class="mono">{{ key }}</dt>
            <dd>
              <span v-for="(v, i) in vals" :key="i" class="prop-value">
                <ValueView :value="v" @navigate="(p) => emit('navigate', p)" />
              </span>
            </dd>
          </template>
        </dl>
      </section>
      <section class="detail-section">
        <h3>Outgoing edges</h3>
        <p v-if="!vertex.outEdges.length" class="hint">None</p>
        <div v-for="group in groupEdges(vertex.outEdges)" :key="'out-' + group.label" class="edge-group">
          <div class="edge-group-label mono">{{ group.label }}</div>
          <ul class="edge-list">
            <li v-for="e in group.edges" :key="idKey(e.edge.id)">
              <button
                type="button"
                class="edge-row mono"
                title="Open edge"
                @click="emit('navigate', { kind: 'edge', id: e.edge.id })"
              >
                →
              </button>
              <button
                type="button"
                class="chip chip-vertex mono"
                @click="emit('navigate', { kind: 'vertex', id: e.other.id })"
              >
                {{ displayName(e.other.props, e.other.id) }}
              </button>
            </li>
          </ul>
        </div>
      </section>
      <section class="detail-section">
        <h3>Incoming edges</h3>
        <p v-if="!vertex.inEdges.length" class="hint">None</p>
        <div v-for="group in groupEdges(vertex.inEdges)" :key="'in-' + group.label" class="edge-group">
          <div class="edge-group-label mono">{{ group.label }}</div>
          <ul class="edge-list">
            <li v-for="e in group.edges" :key="idKey(e.edge.id)">
              <button
                type="button"
                class="edge-row mono"
                title="Open edge"
                @click="emit('navigate', { kind: 'edge', id: e.edge.id })"
              >
                ←
              </button>
              <button
                type="button"
                class="chip chip-vertex mono"
                @click="emit('navigate', { kind: 'vertex', id: e.other.id })"
              >
                {{ displayName(e.other.props, e.other.id) }}
              </button>
            </li>
          </ul>
        </div>
      </section>
    </template>
    <template v-else-if="edge">
      <header class="detail-head">
        <span class="detail-label">{{ edge.edge.label }}</span>
        <span class="detail-id mono">{{ edge.edge.id.value }}</span>
      </header>
      <section class="detail-section">
        <h3>Properties</h3>
        <p v-if="!edge.edge.props || !Object.keys(edge.edge.props).length" class="hint">No properties</p>
        <dl v-else class="props">
          <template v-for="(vals, key) in edge.edge.props" :key="key">
            <dt class="mono">{{ key }}</dt>
            <dd>
              <span v-for="(v, i) in vals" :key="i" class="prop-value">
                <ValueView :value="v" @navigate="(p) => emit('navigate', p)" />
              </span>
            </dd>
          </template>
        </dl>
      </section>
      <section class="detail-section">
        <h3>Endpoints</h3>
        <dl class="props">
          <dt>out</dt>
          <dd>
            <button
              type="button"
              class="chip chip-vertex mono"
              @click="emit('navigate', { kind: 'vertex', id: edge.outV.id })"
            >
              {{ displayName(edge.outV.props, edge.outV.id) }}
            </button>
          </dd>
          <dt>in</dt>
          <dd>
            <button
              type="button"
              class="chip chip-vertex mono"
              @click="emit('navigate', { kind: 'vertex', id: edge.inV.id })"
            >
              {{ displayName(edge.inV.props, edge.inV.id) }}
            </button>
          </dd>
        </dl>
      </section>
    </template>
  </aside>
</template>

<style scoped>
.detail {
  width: 340px;
  flex: none;
  border-left: 1px solid var(--border);
  background: var(--bg-panel);
  padding: var(--space-3);
  overflow-y: auto;
}

.detail.empty {
  padding: var(--space-4);
}

.detail-head {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--border);
  margin-bottom: var(--space-3);
}

.detail-label {
  font-weight: 600;
  font-size: var(--text-md);
}

.detail-id {
  color: var(--fg-muted);
}

.detail-section {
  margin-bottom: var(--space-4);
}

.detail-section h3 {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--fg-muted);
  margin-bottom: var(--space-1);
}

.props {
  display: grid;
  grid-template-columns: minmax(60px, auto) minmax(0, 1fr);
  gap: 6px var(--space-3);
  margin: 0;
}

.props dt {
  color: var(--fg-muted);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.props dd {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
  align-items: flex-start;
}

.props dd :deep(.prop-value) {
  min-width: 0;
  max-width: 100%;
}

.props dd :deep(.string-block.detail) {
  width: 100%;
}

.edge-group {
  margin-bottom: var(--space-2);
}

.edge-group-label {
  color: var(--fg-muted);
  font-size: var(--text-xs);
  margin-bottom: 2px;
}

.edge-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.edge-list li {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.edge-row {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--fg-muted);
  cursor: pointer;
  padding: 0 5px;
  font-size: var(--text-xs);
}

.edge-row:hover {
  border-color: var(--warn);
  color: var(--fg);
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-inset);
  cursor: pointer;
  font-size: var(--text-xs);
  line-height: 1.5;
}

.chip:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.chip-vertex {
  border-left: 3px solid var(--accent);
}
</style>
