<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useConnectionsStore } from '../stores/connections'
import { useSchemaStore } from '../stores/schema'
import { useBrowseStore } from '../stores/browse'
import { useGraphStore } from '../stores/graph'
import ElementTable from './ElementTable.vue'
import ElementDetail from './ElementDetail.vue'
import GraphCanvas from './GraphCanvas.vue'
import { idKey } from '../id'
import type { GremlinID, Value, Vertex } from '../api/types'

const connections = useConnectionsStore()
const schema = useSchemaStore()
const browse = useBrowseStore()
const graph = useGraphStore()

const searchInput = ref('')
const view = ref<'table' | 'graph'>('table')

watch(
  () => schema.selected,
  (sel) => {
    if (sel && connections.activeId) {
      view.value = 'table'
      searchInput.value = ''
      graph.reset()
      void browse.selectLabel(connections.activeId, sel.kind, sel.label)
    }
  },
)

watch(
  () => browse.selected,
  (selected) => {
    graph.select(selected ? idKey(selected.id) : null)
  },
)

watch(view, (next) => {
  if (next === 'graph' && connections.activeId && browse.kind === 'vertex') {
    void graph.seedFromPage(connections.activeId, browse.elements)
  }
})

watch(
  () => browse.elements,
  (elements) => {
    if (view.value === 'graph' && connections.activeId && browse.kind === 'vertex') {
      void graph.seedFromPage(connections.activeId, elements)
    }
  },
)

watch(
  () => browse.detail,
  (detail) => {
    if (detail?.kind === 'edge' && detail.edge && connections.activeId) {
      graph.select(idKey(detail.edge.edge.id))
      void graph.seedFromEdge(connections.activeId, detail.edge.edge)
    }
  },
)

const count = computed(() => {
  const sel = schema.selected
  if (!sel || !schema.schema) {
    return null
  }
  const list = sel.kind === 'vertex' ? schema.schema.vertexLabels : schema.schema.edgeLabels
  return list.find((l) => l.label === sel.label)?.count ?? null
})

const selectedKey = computed(() => (browse.selected ? idKey(browse.selected.id) : null))

const rangeText = computed(() => {
  if (!browse.elements.length) {
    return ''
  }
  return `${browse.offset + 1}–${browse.offset + browse.elements.length}`
})

function submitSearch() {
  if (connections.activeId) {
    void browse.applySearch(connections.activeId, searchInput.value)
  }
}

function clearSearch() {
  searchInput.value = ''
  submitSearch()
}

function prev() {
  if (connections.activeId) {
    void browse.loadPage(connections.activeId, Math.max(0, browse.offset - browse.limit))
  }
}

function next() {
  if (connections.activeId) {
    void browse.loadPage(connections.activeId, browse.offset + browse.limit)
  }
}

function onSelect(el: Value) {
  if (!connections.activeId || !el.id) {
    return
  }
  void browse.selectElement(connections.activeId, browse.kind, el.id, browse.label)
}

function onNavigate(payload: { kind: 'vertex' | 'edge'; id: GremlinID }) {
  if (!connections.activeId) {
    return
  }
  void browse.selectElement(connections.activeId, payload.kind, payload.id)
}

function onGraphSelect(vertex: Vertex) {
  graph.select(idKey(vertex.id))
  if (connections.activeId) {
    void browse.selectElement(connections.activeId, 'vertex', vertex.id, vertex.label)
  }
}

function onGraphExpand(vertex: Vertex) {
  if (connections.activeId) {
    void graph.expand(connections.activeId, vertex)
  }
}

function onGraphCollapse(vertex: Vertex) {
  graph.collapse(vertex)
}

function back() {
  if (connections.activeId) {
    void browse.back(connections.activeId)
  }
}

function forward() {
  if (connections.activeId) {
    void browse.forward(connections.activeId)
  }
}
</script>

<template>
  <section v-if="schema.selected" class="explore">
    <header class="explore-head">
      <div class="title-row">
        <h2 class="label-title mono">{{ schema.selected.label }}</h2>
        <span v-if="count !== null" class="count mono">{{ count.toLocaleString() }}</span>
        <span v-if="browse.kind === 'vertex'" class="view-toggle" role="group" aria-label="View">
          <button
            type="button"
            class="toggle"
            :class="{ active: view === 'table' }"
            :aria-pressed="view === 'table'"
            @click="view = 'table'"
          >
            Table
          </button>
          <button
            type="button"
            class="toggle"
            :class="{ active: view === 'graph' }"
            :aria-pressed="view === 'graph'"
            @click="view = 'graph'"
          >
            Graph
          </button>
        </span>
        <span class="spacer"></span>
        <button type="button" class="btn" :disabled="browse.historyIndex <= 0" @click="back">← Back</button>
        <button
          type="button"
          class="btn"
          :disabled="browse.historyIndex >= browse.history.length - 1"
          @click="forward"
        >
          Forward →
        </button>
      </div>
      <form class="search" @submit.prevent="submitSearch">
        <input
          v-model="searchInput"
          class="input mono"
          placeholder="Search IDs and string properties"
          aria-label="Search elements"
        />
        <button type="submit" class="btn">Search</button>
        <button v-if="browse.search" type="button" class="btn" @click="clearSearch">Clear</button>
      </form>
    </header>
    <div class="explore-body">
      <div class="explore-results">
        <p v-if="browse.error || graph.error" class="error" role="alert">
          {{ browse.error || graph.error }}
        </p>
        <p v-else-if="browse.loading" class="hint">Loading…</p>
        <template v-else-if="view === 'graph'">
          <GraphCanvas
            :nodes="graph.nodes"
            :edges="graph.edges"
            :selected-key="graph.selectedKey"
            :layout="graph.layout"
            @select="onGraphSelect"
            @expand="onGraphExpand"
            @collapse="onGraphCollapse"
            @update:layout="graph.layout = $event"
          />
          <p v-if="graph.warning" class="warning" role="status">{{ graph.warning }}</p>
        </template>
        <template v-else>
          <p v-if="!browse.elements.length" class="hint">
            {{ browse.search ? 'No elements match.' : 'This label has no elements.' }}
          </p>
          <ElementTable
            v-else
            :elements="browse.elements"
            :kind="browse.kind"
            :selected-key="selectedKey"
            @select="onSelect"
            @navigate="onNavigate"
          />
        </template>
        <footer class="pager">
          <button
            type="button"
            class="btn"
            :disabled="browse.offset <= 0 || browse.loading"
            @click="prev"
          >
            Previous
          </button>
          <span class="range mono">{{ rangeText }}</span>
          <button type="button" class="btn" :disabled="!browse.hasMore || browse.loading" @click="next">
            Next
          </button>
        </footer>
      </div>
      <ElementDetail :detail="browse.detail" :loading="browse.detailLoading" @navigate="onNavigate" />
    </div>
  </section>
  <section v-else class="explore empty-state">
    <h2>Explore</h2>
    <p class="hint">Pick a label in the sidebar to browse its elements.</p>
  </section>
</template>

<style scoped>
.explore {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.empty-state {
  display: block;
  padding: var(--space-5);
}

.empty-state h2 {
  font-size: var(--text-lg);
  margin-bottom: var(--space-1);
}

.explore-head {
  padding: var(--space-3) var(--space-4);
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border);
}

.title-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}

.label-title {
  font-size: var(--text-lg);
}

.count {
  color: var(--fg-muted);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}

.spacer {
  flex: 1;
}

.view-toggle {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  margin-left: var(--space-2);
}

.toggle {
  border: 0;
  background: transparent;
  padding: 3px 9px;
  font-size: var(--text-xs);
  cursor: pointer;
  color: var(--fg-muted);
}

.toggle.active {
  background: var(--accent-soft);
  color: var(--fg);
  font-weight: 600;
}

.search {
  display: flex;
  gap: var(--space-2);
  max-width: 520px;
}

.explore-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.explore-results {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  overflow: auto;
}

.pager {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.range {
  color: var(--fg-muted);
  font-size: var(--text-xs);
}

.warning {
  color: var(--warn);
  font-size: var(--text-xs);
}
</style>
