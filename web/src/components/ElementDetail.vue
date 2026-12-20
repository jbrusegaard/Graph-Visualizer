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
      <div class="detail-eyebrow">Selected vertex <span class="sep">/</span> {{ vertex.vertex.label }}</div>
      <header class="detail-head">
        <h2 class="detail-name">{{ displayName(vertex.vertex.props, vertex.vertex.id) }}</h2>
        <span class="detail-type">{{ vertex.vertex.label }}</span>
      </header>
      <p class="detail-note">
        vertex id <span class="detail-id mono">{{ vertex.vertex.id.value }}</span>
        <span class="note-dot">·</span>in {{ vertex.inEdges.length }}
        <span class="note-dot">·</span>out {{ vertex.outEdges.length }}
      </p>

      <section class="detail-section">
        <div class="section-head">
          <span>Properties</span>
          <span class="count">{{ Object.keys(vertex.vertex.props).length }}</span>
        </div>
        <p v-if="!Object.keys(vertex.vertex.props).length" class="hint">No properties</p>
        <dl v-else class="props">
          <div v-for="(vals, key) in vertex.vertex.props" :key="key" class="prop-row">
            <dt class="mono">{{ key }}</dt>
            <dd>
              <span v-for="(v, i) in vals" :key="i" class="prop-value">
                <ValueView :value="v" @navigate="(p) => emit('navigate', p)" />
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <section class="detail-section">
        <div class="section-head">
          <span>Outgoing edges</span>
          <span class="count">{{ vertex.outEdges.length }}</span>
        </div>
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
        <div class="section-head">
          <span>Incoming edges</span>
          <span class="count">{{ vertex.inEdges.length }}</span>
        </div>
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
      <div class="detail-eyebrow">Selected edge <span class="sep">/</span> {{ edge.edge.label }}</div>
      <header class="detail-head">
        <h2 class="detail-name">{{ edge.edge.label }}</h2>
        <span class="detail-type">edge</span>
      </header>
      <p class="detail-note">
        edge id <span class="detail-id mono">{{ edge.edge.id.value }}</span>
      </p>
      <section class="detail-section">
        <div class="section-head">
          <span>Properties</span>
          <span class="count">{{ Object.keys(edge.edge.props || {}).length }}</span>
        </div>
        <p v-if="!edge.edge.props || !Object.keys(edge.edge.props).length" class="hint">No properties</p>
        <dl v-else class="props">
          <div v-for="(vals, key) in edge.edge.props" :key="key" class="prop-row">
            <dt class="mono">{{ key }}</dt>
            <dd>
              <span v-for="(v, i) in vals" :key="i" class="prop-value">
                <ValueView :value="v" @navigate="(p) => emit('navigate', p)" />
              </span>
            </dd>
          </div>
        </dl>
      </section>
      <section class="detail-section">
        <div class="section-head">
          <span>Endpoints</span>
          <span class="count">2</span>
        </div>
        <dl class="props">
          <div class="prop-row">
            <dt class="mono">out</dt>
            <dd>
              <button
                type="button"
                class="chip chip-vertex mono"
                @click="emit('navigate', { kind: 'vertex', id: edge.outV.id })"
              >
                {{ displayName(edge.outV.props, edge.outV.id) }}
              </button>
            </dd>
          </div>
          <div class="prop-row">
            <dt class="mono">in</dt>
            <dd>
              <button
                type="button"
                class="chip chip-vertex mono"
                @click="emit('navigate', { kind: 'vertex', id: edge.inV.id })"
              >
                {{ displayName(edge.inV.props, edge.inV.id) }}
              </button>
            </dd>
          </div>
        </dl>
      </section>
    </template>
    <p v-if="detail && !loading" class="detail-safety">
      <b>Browse is read-only.</b> The query editor can mutate this graph immediately.
    </p>
  </aside>
</template>

<style scoped>
.detail {
  width: var(--detail-w);
  flex: none;
  border-left: 1px solid var(--border);
  background: var(--inspector-bg);
  padding: 14px 18px 12px;
  overflow-y: auto;
}

.detail .hint {
  font-family: var(--font-serif);
  font-size: 13px;
  font-style: italic;
  line-height: 1.5;
}

.detail .empty {
  padding: 6px 0;
}

.detail-eyebrow {
  color: var(--fg-muted);
  font: 600 8.5px/1.4 var(--font-mono);
  letter-spacing: 0.13em;
  text-transform: uppercase;
}

.detail-eyebrow .sep {
  margin: 0 4px;
  color: var(--border-strong);
}

.detail-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 7px 10px;
  margin-top: 4px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--border);
}

.detail-name {
  margin: 0;
  color: var(--fg);
  font: 600 28px/1.08 var(--font-serif);
  letter-spacing: -0.035em;
  overflow-wrap: anywhere;
}

.detail-type {
  display: inline-block;
  padding: 3px 7px 2px;
  border: 1px solid var(--accent);
  border-radius: 10px;
  color: var(--accent);
  font: 600 8px/1.2 var(--font-mono);
  letter-spacing: 0.09em;
  text-transform: uppercase;
  white-space: nowrap;
}

.detail-note {
  margin: 5px 0 0;
  color: var(--fg-muted);
  font: 500 10px/1.5 var(--font-mono);
}

.detail-note .note-dot {
  margin: 0 6px;
  color: var(--border-strong);
}

.detail-id {
  color: var(--fg-muted);
}

.detail-section {
  margin-top: 15px;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 3px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border);
  color: var(--fg-muted);
  font: 600 8.5px/1.2 var(--font-mono);
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.section-head .count {
  color: var(--fg-faint);
  letter-spacing: 0.04em;
}

.detail-section > .hint {
  margin-top: 6px;
  font-family: var(--font-sans);
  font-size: 11px;
  font-style: normal;
}

.props {
  margin: 0;
}

.prop-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 8px;
  align-items: baseline;
  padding: 5px 0;
  border-bottom: 1px solid var(--border);
}

.prop-row:last-child {
  border-bottom: 0;
}

.props dt {
  color: var(--fg-muted);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.props dd {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: flex-start;
  min-width: 0;
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
}

.props dd :deep(.prop-value) {
  min-width: 0;
  max-width: 100%;
}

.props dd :deep(.string-block.detail) {
  width: 100%;
}

.edge-group {
  margin-top: 6px;
}

.edge-group-label {
  margin-bottom: 4px;
  color: var(--rust);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
}

.edge-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 3px;
}

.edge-list li {
  display: flex;
  align-items: center;
  gap: 6px;
}

.edge-row {
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  flex: none;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: var(--fg-faint);
  cursor: pointer;
  font-size: 10px;
  line-height: 1;
}

.edge-row:hover {
  border-color: var(--rust);
  background: var(--rust-soft);
  color: var(--rust);
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px 1px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-panel);
  color: var(--fg);
  cursor: pointer;
  font-size: 10px;
  line-height: 1.5;
  text-align: left;
}

.chip:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.chip-vertex {
  border-left: 2px solid var(--accent);
}

.detail-safety {
  margin-top: 14px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  color: var(--fg-faint);
  font-size: 10px;
  line-height: 1.5;
}

.detail-safety b {
  color: var(--fg-muted);
  font-weight: 600;
}
</style>
