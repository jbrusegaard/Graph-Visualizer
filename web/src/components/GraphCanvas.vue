<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import cytoscape from 'cytoscape'
import fcose from 'cytoscape-fcose'
import type { Edge, Vertex } from '../api/types'
import { displayName } from '../display'
import { idKey } from '../id'
import { labelColor } from '../colors'
import { graphThemeColors } from '../graphTheme'
import { resolvedTheme } from '../theme'

type GraphLayout = 'fcose' | 'concentric' | 'grid'

// The canvas renders at most this many nodes regardless of who supplies them
// (query and browse results, neighbor expansion).
const MAX_NODES = 500

const props = defineProps<{
  nodes: Vertex[]
  edges: Edge[]
  selectedKey: string | null
  layout: string
}>()

const emit = defineEmits<{
  (e: 'select', vertex: Vertex): void
  (e: 'select-edge', edge: Edge): void
  (e: 'expand', vertex: Vertex): void
  (e: 'collapse', vertex: Vertex): void
  (e: 'update:layout', layout: GraphLayout): void
}>()

let fcoseRegistered = false
function ensureFcose() {
  if (!fcoseRegistered) {
    cytoscape.use(fcose as cytoscape.Ext)
    fcoseRegistered = true
  }
}

const container = ref<HTMLDivElement | null>(null)
let cy: cytoscape.Core | null = null
const nodeByKey = new Map<string, Vertex>()

const visibleNodes = computed(() => props.nodes.slice(0, MAX_NODES))
const clippedCount = computed(() => Math.max(0, props.nodes.length - MAX_NODES))

const labelCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const n of visibleNodes.value) {
    counts.set(n.label, (counts.get(n.label) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, count]) => ({ label, count, color: labelColor(label) }))
})

const selectedVertex = computed(() => {
  if (!props.selectedKey) {
    return null
  }
  return visibleNodes.value.find((n) => idKey(n.id) === props.selectedKey) ?? null
})

function layoutOptions(name: string): cytoscape.LayoutOptions {
  if (name === 'concentric') {
    return { name: 'concentric', animate: false, padding: 30, minNodeSpacing: 30 } as cytoscape.LayoutOptions
  }
  if (name === 'grid') {
    return { name: 'grid', animate: false, padding: 30 } as cytoscape.LayoutOptions
  }
  return {
    name: 'fcose',
    animate: false,
    randomize: false,
    fit: true,
    padding: 30,
  } as unknown as cytoscape.LayoutOptions
}

function buildElements(): cytoscape.ElementDefinition[] {
  const elements: cytoscape.ElementDefinition[] = []
  const nodeIds = new Set<string>()
  for (const n of visibleNodes.value) {
    const key = idKey(n.id)
    nodeIds.add(key)
    elements.push({
      data: {
        id: key,
        label: displayName(n.props, n.id),
        color: labelColor(n.label),
        kind: 'vertex',
      },
    })
  }
  for (const e of props.edges) {
    const source = idKey(e.outV)
    const target = idKey(e.inV)
    if (!nodeIds.has(source) || !nodeIds.has(target)) {
      continue
    }
    elements.push({
      data: {
        id: `edge:${idKey(e.id)}`,
        source,
        target,
        label: e.label,
      },
    })
  }
  return elements
}

function buildStyles(): cytoscape.StylesheetJson {
  const colors = graphThemeColors(resolvedTheme.value)
  return [
    {
      selector: 'node',
      style: {
        'background-color': 'data(color)',
        label: 'data(label)',
        color: colors.foreground,
        'font-size': 11,
        'font-family': 'ui-monospace, monospace',
        'text-valign': 'bottom',
        'text-margin-y': 4,
        'text-outline-color': colors.outline,
        'text-outline-width': 2,
        width: 26,
        height: 26,
        'border-width': 1,
        'border-color': colors.outline,
      },
    },
    {
      selector: 'node:selected',
      style: {
        'border-width': 3,
        'border-color': colors.selected,
      },
    },
    {
      selector: 'edge',
      style: {
        width: 1.5,
        'line-color': colors.edge,
        'target-arrow-color': colors.edge,
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
        'arrow-scale': 0.8,
      },
    },
    {
      selector: 'edge.show-label',
      style: {
        label: 'data(label)',
        'font-size': 10,
        'font-family': 'ui-monospace, monospace',
        color: colors.foreground,
        'text-background-color': colors.labelBackground,
        'text-background-opacity': 0.9,
        'text-background-padding': '2px',
      },
    },
  ] as unknown as cytoscape.StylesheetJson
}

function applySelection() {
  if (!cy) {
    return
  }
  cy.elements().unselect()
  if (props.selectedKey) {
    cy.getElementById(props.selectedKey).select()
  }
}

function createCy() {
  const el = container.value
  if (!el) {
    return
  }
  if (!visibleNodes.value.length) {
    cy?.destroy()
    cy = null
    return
  }
  ensureFcose()
  cy?.destroy()
  nodeByKey.clear()
  const edgeByKey = new Map<string, Edge>()
  for (const n of visibleNodes.value) {
    nodeByKey.set(idKey(n.id), n)
  }
  for (const e of props.edges) {
    edgeByKey.set(`edge:${idKey(e.id)}`, e)
  }
  cy = cytoscape({
    container: el,
    elements: buildElements(),
    style: buildStyles(),
    layout: layoutOptions(props.layout),
  })
  // Debug handle for e2e tests: the rendered graph instance lives on the canvas host.
  ;(el as unknown as { __cy?: cytoscape.Core }).__cy = cy
  cy.on('tap', 'node', (evt) => {
    const v = nodeByKey.get(evt.target.id())
    if (v) {
      emit('select', v)
    }
  })
  cy.on('dbltap', 'node', (evt) => {
    const v = nodeByKey.get(evt.target.id())
    if (v) {
      emit('expand', v)
    }
  })
  cy.on('tap', 'edge', (evt) => {
    const e = edgeByKey.get(evt.target.id())
    if (e) {
      emit('select-edge', e)
    }
  })
  cy.on('mouseover', 'edge', (evt) => {
    evt.target.addClass('show-label')
  })
  cy.on('mouseout', 'edge', (evt) => {
    evt.target.removeClass('show-label')
  })
  applySelection()
}

function fit() {
  cy?.fit(undefined, 30)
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

watch(
  () => [props.nodes, props.edges],
  () => createCy(),
)
watch(
  () => props.selectedKey,
  () => applySelection(),
)
watch(resolvedTheme, () => {
  cy?.style(buildStyles())
})
watch(
  () => props.layout,
  (name) => {
    if (cy) {
      cy.layout(layoutOptions(name)).run()
    }
  },
)
onMounted(() => createCy())
onBeforeUnmount(() => {
  cy?.destroy()
  cy = null
})
</script>

<template>
  <div class="graph">
    <div class="graph-toolbar">
      <button type="button" class="btn" @click="fit">Fit</button>
      <select class="layout-select" :value="layout" aria-label="Layout" @change="changeLayout">
        <option value="fcose">Force</option>
        <option value="concentric">Concentric</option>
        <option value="grid">Grid</option>
      </select>
      <button type="button" class="btn" :disabled="!selectedVertex" @click="expandSelected">Expand</button>
      <button type="button" class="btn" :disabled="!selectedVertex" @click="collapseSelected">Collapse</button>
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
    <p v-if="clippedCount > 0" class="graph-warning" role="status">
      Showing the first {{ MAX_NODES }} of {{ nodes.length }} nodes.
    </p>
    <p v-if="!nodes.length" class="hint graph-empty">No vertices or edges to plot.</p>
    <div v-show="nodes.length" ref="container" class="graph-canvas"></div>
  </div>
</template>

<style scoped>
.graph {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.graph-toolbar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.layout-select {
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--bg-panel);
  height: 29px;
  padding: 0 6px;
  font-size: var(--text-sm);
}

.spacer {
  flex: 1;
}

.legend {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
  font-size: var(--text-xs);
  color: var(--fg-muted);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.legend-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
}

.legend-count,
.node-total {
  color: var(--fg-faint);
}

.graph-empty {
  padding: var(--space-5);
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  background: var(--bg-panel);
}

.graph-warning {
  color: var(--warn);
  font-size: var(--text-xs);
}

.graph-canvas {
  flex: 1;
  min-height: 360px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background:
    radial-gradient(circle, var(--border) 1px, transparent 1px) 0 0 / 18px 18px,
    var(--bg-panel);
}
</style>
