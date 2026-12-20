<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { Edge, Vertex } from '../api/types'
import { idKey } from '../id'
import { displayName } from '../display'
import {
  graphLabel,
  graphLabelCounts,
  visibleGraphNodes,
  type GraphLayout,
} from '../graphModel'
import CytoscapeGraph from './CytoscapeGraph.vue'
import ThreeGraph from './ThreeGraph.vue'
import { resolvedTheme } from '../theme'

defineOptions({ name: 'GraphCanvas' })

type Renderer = 'cytoscape' | 'three'
type RendererHandle = { fit: () => void }
type ReadTokenKind = 'entity' | 'relation' | 'separator' | 'note'
type ReadToken = { text: string; kind: ReadTokenKind }

const props = defineProps<{
  nodes: Vertex[]
  edges: Edge[]
  selectedKey: string | null
  layout: GraphLayout
}>()

const emit = defineEmits<{
  (e: 'select', vertex: Vertex): void
  (e: 'select-edge', edge: Edge): void
  (e: 'expand', vertex: Vertex): void
  (e: 'collapse', vertex: Vertex): void
  (e: 'update:layout', layout: GraphLayout): void
}>()

const renderer = ref<Renderer>('cytoscape')
const rendererError = ref<string | null>(null)
const showLabels = ref(false)
const activeRenderer = ref<RendererHandle | null>(null)
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

const visibleNodes = computed(() => visibleGraphNodes(props.nodes))
const visibleNodeByKey = computed(
  () => new Map(visibleNodes.value.map((node) => [idKey(node.id), node])),
)
const visibleEdges = computed(() =>
  props.edges.filter(
    (edge) =>
      visibleNodeByKey.value.has(idKey(edge.outV)) && visibleNodeByKey.value.has(idKey(edge.inV)),
  ),
)
const clippedCount = computed(() => Math.max(0, props.nodes.length - visibleNodes.value.length))
const labelCounts = computed(() => graphLabelCounts(visibleNodes.value, resolvedTheme.value))
const selectedVertex = computed(() => {
  if (!props.selectedKey) {
    return null
  }
  return visibleNodeByKey.value.get(props.selectedKey) ?? null
})

interface IncidentEdge {
  direction: 'out' | 'in'
  edge: Edge
  other: Vertex
}

const incidentEdges = computed<IncidentEdge[]>(() => {
  const vertex = selectedVertex.value
  if (!vertex) {
    return []
  }
  const key = idKey(vertex.id)
  const outgoing: IncidentEdge[] = []
  const incoming: IncidentEdge[] = []
  for (const edge of visibleEdges.value) {
    const outKey = idKey(edge.outV)
    const inKey = idKey(edge.inV)
    if (outKey === key) {
      const other = visibleNodeByKey.value.get(inKey)
      if (other) {
        outgoing.push({ direction: 'out', edge, other })
      }
    } else if (inKey === key) {
      const other = visibleNodeByKey.value.get(outKey)
      if (other) {
        incoming.push({ direction: 'in', edge, other })
      }
    }
  }
  return [...outgoing, ...incoming]
})

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`
}

function readName(vertex: Vertex): string {
  return graphLabel(displayName(vertex.props, vertex.id))
}

const readTokens = computed<ReadToken[]>(() => {
  const vertex = selectedVertex.value
  if (!vertex) {
    return [
      { text: plural(visibleNodes.value.length, 'vertex', 'vertices'), kind: 'entity' },
      { text: '·', kind: 'separator' },
      { text: `${plural(visibleEdges.value.length, 'edge')} in view.`, kind: 'note' },
    ]
  }

  const selectedName = readName(vertex)
  if (!incidentEdges.value.length) {
    return [
      { text: selectedName, kind: 'entity' },
      { text: 'has no visible edges in this view.', kind: 'note' },
    ]
  }

  const tokens: ReadToken[] = []
  for (const [index, item] of incidentEdges.value.slice(0, 2).entries()) {
    if (index > 0) {
      tokens.push({ text: '·', kind: 'separator' })
    }
    const otherName = readName(item.other)
    const from = item.direction === 'out' ? selectedName : otherName
    const to = item.direction === 'out' ? otherName : selectedName
    tokens.push({ text: from, kind: 'entity' })
    tokens.push({ text: `— ${graphLabel(item.edge.label)} →`, kind: 'relation' })
    tokens.push({ text: to, kind: 'entity' })
  }
  const hidden = incidentEdges.value.length - 2
  if (hidden > 0) {
    tokens.push({ text: `+${hidden} more`, kind: 'note' })
  }
  return tokens
})

const copiedText = computed(() => readTokens.value.map((token) => token.text).join(' '))

async function copySummary() {
  if (!navigator.clipboard?.writeText) {
    return
  }
  try {
    await navigator.clipboard.writeText(copiedText.value)
    copied.value = true
    if (copyTimer) {
      clearTimeout(copyTimer)
    }
    copyTimer = setTimeout(() => {
      copied.value = false
      copyTimer = null
    }, 1600)
  } catch {
    copied.value = false
  }
}

function setRenderer(next: Renderer) {
  rendererError.value = null
  renderer.value = next
}

function handleFallback(message: string) {
  rendererError.value = message
  renderer.value = 'cytoscape'
}

function fit() {
  activeRenderer.value?.fit()
}

function toggleLabels() {
  showLabels.value = !showLabels.value
}

function changeLayout(event: Event) {
  emit('update:layout', (event.target as HTMLSelectElement).value as GraphLayout)
}

function expandSelected() {
  if (selectedVertex.value) {
    emit('expand', selectedVertex.value)
  }
}

function collapseSelected() {
  if (selectedVertex.value) {
    emit('collapse', selectedVertex.value)
  }
}

onBeforeUnmount(() => {
  if (copyTimer) {
    clearTimeout(copyTimer)
  }
})
</script>

<template>
  <div class="graph">
    <div class="graph-toolbar">
      <div class="renderer-switch" role="group" aria-label="Graph renderer">
        <button
          type="button"
          class="btn toggle-btn"
          :class="{ active: renderer === 'cytoscape' }"
          :aria-pressed="renderer === 'cytoscape'"
          @click="setRenderer('cytoscape')"
        >Cytoscape</button>
        <button
          type="button"
          class="btn toggle-btn"
          :class="{ active: renderer === 'three' }"
          :aria-pressed="renderer === 'three'"
          @click="setRenderer('three')"
        >Three.js</button>
      </div>
      <span class="tool-rule" aria-hidden="true"></span>
      <button type="button" class="btn graph-tool" @click="fit">Fit</button>
      <select class="layout-select" :value="layout" aria-label="Layout" @change="changeLayout">
        <option value="fcose">Force</option>
        <option value="concentric">Concentric</option>
        <option value="grid">Grid</option>
      </select>
      <button type="button" class="btn graph-tool" :disabled="!selectedVertex" @click="expandSelected">Expand</button>
      <button type="button" class="btn graph-tool" :disabled="!selectedVertex" @click="collapseSelected">Collapse</button>
      <button
        type="button"
        class="btn toggle-btn graph-tool"
        :class="{ active: showLabels }"
        :aria-pressed="showLabels"
        title="Show labels on every node"
        @click="toggleLabels"
      >
        Labels
      </button>
      <span class="spacer"></span>
      <span class="legend">
        <span v-for="item in labelCounts" :key="item.label" class="legend-item">
          <span class="legend-dot" :style="{ background: item.color }"></span>
          <span class="mono">{{ item.label }}</span>
          <span class="legend-count mono">{{ item.count }}</span>
        </span>
        <span class="node-total mono">{{ visibleNodes.length }} nodes</span>
      </span>
    </div>
    <p v-if="rendererError" class="graph-warning" role="status">{{ rendererError }}</p>
    <p v-if="clippedCount > 0" class="graph-warning" role="status">
      Showing the first {{ visibleNodes.length }} of {{ nodes.length }} nodes.
    </p>
    <p v-if="!nodes.length" class="hint graph-empty">No vertices or edges to plot.</p>
    <CytoscapeGraph
      v-if="renderer === 'cytoscape' && visibleNodes.length"
      ref="activeRenderer"
      :nodes="visibleNodes"
      :edges="edges"
      :selected-key="selectedKey"
      :layout="layout"
      :show-labels="showLabels"
      @select="emit('select', $event)"
      @select-edge="emit('select-edge', $event)"
      @expand="emit('expand', $event)"
    />
    <ThreeGraph
      v-else-if="renderer === 'three' && visibleNodes.length"
      ref="activeRenderer"
      :nodes="visibleNodes"
      :edges="edges"
      :selected-key="selectedKey"
      :layout="layout"
      :show-labels="showLabels"
      @select="emit('select', $event)"
      @select-edge="emit('select-edge', $event)"
      @expand="emit('expand', $event)"
      @fallback="handleFallback"
    />
    <div v-if="visibleNodes.length" class="read-strip" aria-label="Graph summary">
      <span class="ledger-kicker">Read as</span>
      <div class="sentence" aria-live="polite">
        <span
          v-for="(token, index) in readTokens"
          :key="index"
          :class="'read-' + token.kind"
        >{{ token.text }}</span>
      </div>
      <button
        type="button"
        class="copy-btn"
        :aria-label="copied ? 'Graph summary copied' : 'Copy graph summary'"
        @click="copySummary"
      >{{ copied ? 'Copied' : 'Copy' }}</button>
    </div>
  </div>
</template>

<style scoped>
.graph {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.graph-toolbar {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  row-gap: 6px;
  flex: none;
}

.renderer-switch {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-inset);
}

.renderer-switch .btn {
  height: 24px;
  padding: 0 7px;
  border-color: transparent;
  border-radius: 2px;
  background: transparent;
  color: var(--fg-muted);
  font-size: 10.5px;
  font-weight: 600;
}

.renderer-switch .btn:hover {
  border-color: var(--border);
  background: var(--bg-panel);
  color: var(--fg);
}

.renderer-switch .btn.active,
.graph-toolbar .toggle-btn.active {
  border-color: var(--fg);
  background: var(--fg);
  color: var(--bg-panel);
}

.tool-rule {
  width: 1px;
  height: 18px;
  margin: 0 2px;
  background: var(--border);
  flex: none;
}

.graph-tool {
  height: 28px;
  padding: 0 8px;
  border-color: transparent;
  background: transparent;
  color: var(--fg-muted);
  font-size: 10.5px;
  font-weight: 600;
}

.graph-tool:hover:not(:disabled) {
  border-color: var(--border);
  background: var(--bg-panel);
  color: var(--fg);
}

.graph-toolbar .graph-tool.toggle-btn {
  height: 28px;
}

.graph-toolbar .graph-tool.toggle-btn:not(.active) {
  background: transparent;
  color: var(--fg-muted);
}

.layout-select {
  height: 28px;
  padding: 0 5px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: var(--fg-muted);
  font-family: var(--font-mono);
  font-size: 10px;
  cursor: pointer;
}

.layout-select:hover {
  border-color: var(--border);
  background: var(--bg-panel);
  color: var(--fg);
}

.layout-select:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}

.spacer {
  flex: 1;
}

.legend {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
  margin-left: auto;
  font-size: 9.5px;
  color: var(--fg-muted);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.legend-count,
.node-total {
  color: var(--fg-faint);
  font-size: 9px;
}

.node-total {
  padding-left: 8px;
  border-left: 1px solid var(--border);
  letter-spacing: 0.03em;
}

.graph-empty {
  margin: 0;
  padding: var(--space-5);
  border: 1px dashed var(--border);
  border-radius: 2px;
  background: var(--bg-panel);
  font-family: var(--font-serif);
  font-style: italic;
}

.graph-warning {
  margin: 0;
  color: var(--warn);
  font-size: 10.5px;
}

.read-strip {
  flex: none;
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-height: 34px;
  padding: 10px 2px 0;
  border-top: 1px solid var(--border);
}

.ledger-kicker {
  flex: none;
  color: var(--fg-muted);
  font: 600 8.5px/1.35 var(--font-mono);
  letter-spacing: 0.15em;
  text-transform: uppercase;
  white-space: nowrap;
}

.sentence {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 5px;
  color: var(--fg);
  font: 400 18px/1.3 var(--font-serif);
  letter-spacing: -0.015em;
}

.read-entity {
  font-family: var(--font-serif);
}

.read-relation {
  color: var(--rust);
  font: 600 9.5px/1.35 var(--font-sans);
  letter-spacing: 0.11em;
  text-transform: uppercase;
  white-space: nowrap;
}

.read-separator {
  color: var(--fg-faint);
  font-family: var(--font-serif);
}

.read-note {
  color: var(--fg-muted);
  font: italic 11px/1.4 var(--font-serif);
}

.copy-btn {
  flex: none;
  border: 0;
  background: none;
  padding: 2px 1px;
  color: var(--accent);
  font: 600 10.5px/1.4 var(--font-sans);
  white-space: nowrap;
}

.copy-btn:hover {
  color: var(--rust);
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
