<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useBrowseStore } from '../stores/browse'
import { useConnectionsStore } from '../stores/connections'
import { useGraphStore } from '../stores/graph'
import { useQueryStore } from '../stores/query'
import { useSchemaStore } from '../stores/schema'
import { useWorkspaceStore, type ResultView } from '../stores/workspace'
import { landingChips, type QueryChip } from '../queryScripts'
import { idKey } from '../id'
import GraphCanvas from './GraphCanvas.vue'
import QueryResultTable from './QueryResultTable.vue'
import ElementTable from './ElementTable.vue'
import ElementDetail from './ElementDetail.vue'
import type { Edge, GremlinID, PropertyUpdateRequest, Value, Vertex } from '../api/types'

const connections = useConnectionsStore()
const schema = useSchemaStore()
const workspace = useWorkspaceStore()
const query = useQueryStore()
const browse = useBrowseStore()
const graph = useGraphStore()

const searchInput = ref('')

const connId = computed(() => connections.activeId)
const activeSource = computed(() => connections.activeProfile?.traversalSource || 'g')
const chips = computed(() => landingChips(activeSource.value, schema.schema))

const selectedKey = computed(() => (browse.selected ? idKey(browse.selected.id) : null))
const graphSelectedKey = computed(() =>
  browse.selected?.kind === 'vertex' ? idKey(browse.selected.id) : null,
)

const countText = computed(() => {
  if (workspace.source === 'browse') {
    return browse.elements.length
      ? `${browse.offset + 1}–${browse.offset + browse.elements.length}`
      : '0 elements'
  }
  const n = query.result?.results.length ?? 0
  return `${n} result${n === 1 ? '' : 's'}`
})

const rawJson = computed(() => {
  if (workspace.source === 'browse') {
    return JSON.stringify(browse.elements, null, 2)
  }
  return JSON.stringify(query.result?.results ?? [], null, 2)
})

const hasDetail = computed(() => browse.selected !== null || browse.detailLoading)
const truncated = computed(() => workspace.source === 'query' && query.result?.truncated === true)

watch(
  () => browse.selected,
  (selected) => {
    graph.select(selected?.kind === 'vertex' ? idKey(selected.id) : null)
  },
  { immediate: true },
)

watch(
  () => [browse.kind, browse.label],
  () => {
    searchInput.value = ''
  },
)

function runChip(chip: QueryChip) {
  query.script = chip.script
  if (connId.value) {
    void workspace.runQuery(connId.value)
  }
}

async function setView(view: ResultView) {
  await workspace.setView(view, connId.value ?? undefined)
}

async function submitSearch() {
  if (!connId.value) {
    return
  }
  await browse.applySearch(connId.value, searchInput.value)
  await workspace.browsePageChanged(connId.value)
}

async function clearSearch() {
  searchInput.value = ''
  await submitSearch()
}

async function prev() {
  if (!connId.value) {
    return
  }
  await browse.loadPage(connId.value, Math.max(0, browse.offset - browse.limit))
  await workspace.browsePageChanged(connId.value)
}

async function next() {
  if (!connId.value) {
    return
  }
  await browse.loadPage(connId.value, browse.offset + browse.limit)
  await workspace.browsePageChanged(connId.value)
}

function select(kind: 'vertex' | 'edge', id: GremlinID, label?: string) {
  if (!connId.value) {
    return
  }
  void browse.selectElement(connId.value, kind, id, label)
}

function onBrowseSelect(el: Value) {
  if (!el.id) {
    return
  }
  select(browse.kind, el.id, browse.label)
}

function onQuerySelect(payload: { kind: 'vertex' | 'edge'; id: GremlinID; label?: string }) {
  select(payload.kind, payload.id, payload.label)
}

function onNavigate(payload: { kind: 'vertex' | 'edge'; id: GremlinID }) {
  select(payload.kind, payload.id)
}

function onGraphSelect(vertex: Vertex) {
  select('vertex', vertex.id, vertex.label)
}

function onGraphEdgeSelect(edge: Edge) {
  select('edge', edge.id, edge.label)
}

function onGraphExpand(vertex: Vertex) {
  if (connId.value) {
    void graph.expand(connId.value, vertex)
  }
}

function onGraphCollapse(vertex: Vertex) {
  graph.collapse(vertex)
}

function back() {
  if (connId.value) {
    void browse.back(connId.value)
  }
}

function forward() {
  if (connId.value) {
    void browse.forward(connId.value)
  }
}

async function onUpdateProperty(update: PropertyUpdateRequest) {
  const id = connId.value
  if (!id) {
    return
  }
  const detail = await browse.updateProperty(id, update)
  if (detail) {
    await workspace.propertyUpdated(id, detail)
  }
}
</script>

<template>
  <section class="result-area">
    <div v-if="workspace.source === null" class="landing">
      <div class="landing-copy">
        <div class="eyebrow">Reading desk <span class="slash">/</span> Start here</div>
        <h2 class="landing-title">Begin with a question.</h2>
        <p class="hint">Write a Gremlin query above, or pick a label on the left.</p>
      </div>
      <div class="landing-chips">
        <button
          v-for="chip in chips"
          :key="chip.label"
          type="button"
          class="btn mono"
          :title="chip.script"
          @click="runChip(chip)"
        >
          {{ chip.label }}
        </button>
      </div>
    </div>

    <p
      v-else-if="workspace.source === 'query' && query.running"
      class="hint running"
      role="status"
    >
      Running…
    </p>

    <template v-else>
      <div class="result-head">
        <span class="result-count mono">{{ countText }}</span>
        <div class="view-toggle" role="group" aria-label="Result view">
          <button
            type="button"
            class="toggle"
            :class="{ active: workspace.view === 'graph' }"
            :aria-pressed="workspace.view === 'graph'"
            :disabled="!workspace.graphable"
            @click="setView('graph')"
          >
            Graph
          </button>
          <button
            type="button"
            class="toggle"
            :class="{ active: workspace.view === 'table' }"
            :aria-pressed="workspace.view === 'table'"
            @click="setView('table')"
          >
            Table
          </button>
        </div>
        <span v-if="!workspace.graphable && workspace.view !== 'raw'" class="graph-note hint">
          No vertices or edges in this result — showing Table.
        </span>
        <span class="spacer"></span>
        <button
          type="button"
          class="toggle raw-toggle"
          :class="{ active: workspace.view === 'raw' }"
          :aria-pressed="workspace.view === 'raw'"
          @click="setView('raw')"
        >
          Raw JSON
        </button>
      </div>

      <p v-if="truncated" class="truncated" role="status">
        Showing first {{ query.result?.results.length }} results (maxResults). Add limit() to your
        query to limit server work.
      </p>

      <div class="result-body">
        <div class="view-body" :class="{ 'graph-body': workspace.view === 'graph' }">
          <p v-if="workspace.source === 'browse' && browse.loading" class="hint">Loading…</p>

          <template v-else-if="workspace.view === 'graph'">
            <div v-if="graph.nodes.length" class="graph-intro">
              <div class="eyebrow">Graph reading <span class="slash">/</span> {{ countText }}</div>
              <h2 class="graph-heading">The shape <em>of</em> this result</h2>
              <p class="graph-subtitle">Select a vertex to read its properties and relationships.</p>
            </div>
            <GraphCanvas
              v-if="graph.nodes.length"
              :nodes="graph.nodes"
              :edges="graph.edges"
              :selected-key="graphSelectedKey"
              :layout="graph.layout"
              @select="onGraphSelect"
              @select-edge="onGraphEdgeSelect"
              @expand="onGraphExpand"
              @collapse="onGraphCollapse"
              @update:layout="graph.layout = $event"
            />
            <p v-else-if="graph.loading" class="hint">Loading graph…</p>
            <p v-else class="hint">No vertices or edges to plot.</p>
            <p v-if="graph.error || graph.warning" class="warning" role="status">
              {{ graph.error || graph.warning }}
            </p>
          </template>

          <template v-else-if="workspace.view === 'table'">
            <template v-if="workspace.source === 'browse'">
              <form class="search" @submit.prevent="submitSearch">
                <input
                  v-model="searchInput"
                  class="input mono"
                  placeholder="Search IDs and string properties"
                  aria-label="Search elements"
                />
                <button type="submit" class="btn">Search</button>
                <button v-if="browse.search" type="button" class="btn" @click="clearSearch">
                  Clear
                </button>
              </form>
              <p v-if="!browse.elements.length" class="hint">
                {{ browse.search ? 'No elements match.' : 'This label has no elements.' }}
              </p>
              <ElementTable
                v-else
                :elements="browse.elements"
                :kind="browse.kind"
                :selected-key="selectedKey"
                @select="onBrowseSelect"
                @navigate="onNavigate"
              />
              <footer class="pager">
                <button
                  type="button"
                  class="btn"
                  :disabled="browse.offset <= 0 || browse.loading"
                  @click="prev"
                >
                  Previous
                </button>
                <span class="range mono">{{ countText }}</span>
                <button
                  type="button"
                  class="btn"
                  :disabled="!browse.hasMore || browse.loading"
                  @click="next"
                >
                  Next
                </button>
              </footer>
            </template>
            <template v-else>
              <p v-if="!query.result?.results.length" class="hint">No results.</p>
              <QueryResultTable
                v-else
                :results="query.result?.results ?? []"
                :selected-key="selectedKey"
                @select="onQuerySelect"
              />
            </template>
          </template>

          <pre v-else class="raw mono">{{ rawJson }}</pre>
        </div>

        <div v-if="hasDetail && workspace.view !== 'raw'" class="detail-wrap">
          <div class="detail-nav">
            <button
              type="button"
              class="btn"
              :disabled="browse.historyIndex <= 0"
              @click="back"
            >
              ← Back
            </button>
            <button
              type="button"
              class="btn"
              :disabled="browse.historyIndex >= browse.history.length - 1"
              @click="forward"
            >
              Forward →
            </button>
          </div>
          <ElementDetail
            :detail="browse.detail"
            :loading="browse.detailLoading"
            :saving="browse.propertySaving"
            :error="browse.propertyError"
            @navigate="onNavigate"
            @update-property="onUpdateProperty"
          />
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.result-area {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 10px 16px 14px 20px;
  overflow: hidden;
}

.eyebrow {
  color: var(--fg-muted);
  font: 600 9px/1.4 var(--font-mono);
  letter-spacing: 0.13em;
  text-transform: uppercase;
}

.eyebrow .slash {
  margin: 0 5px;
  color: var(--border-strong);
}

.landing {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 700px;
  padding: 36px 4px 20px;
}

.landing-title {
  margin: 8px 0 0;
  font: 600 32px/1.05 var(--font-serif);
  letter-spacing: -0.035em;
}

.landing-copy .hint {
  margin-top: 9px;
  font-size: 12.5px;
}

.landing-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.landing-chips .btn {
  padding: 6px 10px;
  border-color: var(--border-strong);
  background: var(--bg-panel);
  font-size: 10.5px;
}

.landing-chips .btn:hover {
  border-color: var(--fg-muted);
  background: var(--bg-panel);
}

.running {
  padding: 30px 4px;
  color: var(--fg-muted);
  font-family: var(--font-serif);
  font-size: 24px;
  font-style: italic;
}

.result-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}

.result-count {
  color: var(--fg-muted);
  font: 600 9.5px/1.4 var(--font-mono);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  font-variant-numeric: tabular-nums;
}

.view-toggle {
  display: inline-flex;
  gap: 2px;
  border: 0;
  border-radius: 0;
  overflow: visible;
  margin-left: 2px;
}

.toggle {
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  padding: 4px 9px 5px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  color: var(--fg-muted);
  transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease;
}

.toggle:hover:not(:disabled) {
  background: var(--bg-panel);
  color: var(--fg);
}

.toggle.active {
  background: transparent;
  color: var(--fg);
  font-weight: 600;
  border-bottom-color: var(--rust);
}

.toggle:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.raw-toggle {
  border: 1px solid transparent;
  border-radius: 3px;
  padding: 4px 9px;
  font-weight: 500;
}

.raw-toggle:hover:not(:disabled) {
  border-color: var(--border);
}

.toggle.raw-toggle.active {
  border-color: var(--fg);
  background: var(--fg);
  color: var(--bg-panel);
}

.spacer {
  flex: 1;
}

.graph-note {
  font-size: var(--text-xs);
}

.truncated {
  flex: none;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--warn);
  padding: 4px 8px;
  border-left: 2px solid var(--rust);
  border-radius: 0 2px 2px 0;
  background: var(--rust-soft);
}

.result-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.view-body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  overflow: auto;
}

.view-body.graph-body {
  gap: 7px;
  overflow: hidden;
}

.graph-intro {
  flex: none;
  padding: 4px 2px 0;
}

.graph-heading {
  margin: 7px 0 0;
  font: 600 28px/1.05 var(--font-serif);
  letter-spacing: -0.035em;
}

.graph-heading em {
  padding: 0 3px;
  color: var(--rust);
  font-size: 0.88em;
  font-weight: 400;
}

.graph-subtitle {
  margin: 7px 0 0;
  color: var(--fg-muted);
  font-size: 12px;
}

.search {
  flex: none;
  display: flex;
  gap: var(--space-2);
  max-width: 520px;
}

.pager {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.range {
  color: var(--fg-muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}

.warning {
  color: var(--warn);
  font-size: 10.5px;
}

.raw {
  flex: 1;
  margin: 0;
  padding: var(--space-3);
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: 2px;
  overflow: auto;
  white-space: pre;
}

.detail-wrap {
  flex: none;
  width: var(--detail-w);
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--inspector-bg);
}

.detail-nav {
  flex: none;
  display: flex;
  gap: 6px;
  padding: 6px 14px;
  border-bottom: 1px solid var(--border);
}

.detail-nav .btn {
  padding: 2px 7px;
  border-color: transparent;
  background: transparent;
  color: var(--fg-muted);
  font-size: 10px;
}

.detail-nav .btn:hover:not(:disabled) {
  border-color: var(--border);
  background: var(--bg-panel);
  color: var(--fg);
}

.detail-wrap :deep(.detail) {
  width: auto;
  border-left: 0;
  flex: 1;
  min-height: 0;
}
</style>
