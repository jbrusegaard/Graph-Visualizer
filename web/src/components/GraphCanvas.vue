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
const wrap = ref<HTMLDivElement | null>(null)
let cy: cytoscape.Core | null = null
const nodeByKey = new Map<string, Vertex>()
const showLabels = ref(false)
const hoveredKey = ref<string | null>(null)
const overlayTick = ref(0)

// Fit the graph to the canvas without blowing small graphs up past a
// comfortable reading size. Users can still zoom in further manually.
const MAX_FIT_ZOOM = 1.25
const MAX_LABEL_CHARS = 32
const NODE_LABEL_FONT = 11

function graphLabel(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= MAX_LABEL_CHARS) {
    return flat
  }
  return `${flat.slice(0, MAX_LABEL_CHARS - 1)}…`
}

function bumpOverlay() {
  overlayTick.value++
}

// Hover/selected labels are rendered as a DOM pill so they stay readable at
// any zoom level. "Labels" draws the rest on the canvas.
const labelOverlay = computed<{
  text: string
  x: number
  y: number
  above: boolean
  selected: boolean
} | null>(() => {
  overlayTick.value
  if (!cy || !container.value) {
    return null
  }
  const key = hoveredKey.value ?? props.selectedKey
  if (!key) {
    return null
  }
  const vertex = nodeByKey.get(key)
  if (!vertex) {
    return null
  }
  const node = cy.getElementById(key) as unknown as {
    length?: number
    renderedPosition?: () => { x: number; y: number }
    renderedHeight?: () => number
  }
  if (!node || node.length === 0 || typeof node.renderedPosition !== 'function') {
    return null
  }
  const pos = node.renderedPosition()
  const zoom = cy.zoom()
  const half =
    (typeof node.renderedHeight === 'function' ? node.renderedHeight() : 26 * zoom) / 2
  const hostRect = container.value.getBoundingClientRect()
  const wrapRect = wrap.value?.getBoundingClientRect()
  const offsetX = wrapRect ? hostRect.left - wrapRect.left : 0
  const offsetY = wrapRect ? hostRect.top - wrapRect.top : 0
  const height = wrap.value?.clientHeight ?? hostRect.height
  const below = pos.y + half + 30 <= height
  return {
    text: graphLabel(displayName(vertex.props, vertex.id)),
    x: offsetX + pos.x,
    y: offsetY + (below ? pos.y + half + 6 : pos.y - half - 6),
    above: !below,
    selected: hoveredKey.value === null,
  }
})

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
    nodeDimensionsIncludeLabels: false,
    idealEdgeLength: 120,
    nodeRepulsion: 16000,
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
        label: graphLabel(displayName(n.props, n.id)),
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
        label: graphLabel(e.label),
      },
    })
  }
  return elements
}

function buildStyles(): cytoscape.StylesheetJson {
  const colors = graphThemeColors(resolvedTheme.value)
  const nodeLabelStyle = {
    label: 'data(label)',
    'font-size': NODE_LABEL_FONT,
    'font-family': 'ui-monospace, monospace',
    color: colors.foreground,
    'text-valign': 'bottom',
    'text-halign': 'center',
    'text-margin-y': 5,
    'text-max-width': 132,
    'text-wrap': 'ellipsis',
    'text-background-color': colors.labelBackground,
    'text-background-opacity': 0.96,
    'text-background-padding': '3px',
    'text-background-shape': 'roundrectangle',
    'text-border-color': colors.labelBorder,
    'text-border-width': 1,
    'text-border-opacity': 1,
  }
  const edgeLabelStyle = {
    label: 'data(label)',
    'font-size': 11,
    'font-family': 'ui-monospace, monospace',
    color: colors.foreground,
    'text-max-width': 120,
    'text-wrap': 'ellipsis',
    'text-background-color': colors.labelBackground,
    'text-background-opacity': 0.96,
    'text-background-padding': '2px',
    'text-background-shape': 'roundrectangle',
    'text-border-color': colors.labelBorder,
    'text-border-width': 1,
    'text-border-opacity': 1,
  }
  return [
    {
      selector: 'node',
      style: {
        'background-color': 'data(color)',
        label: '',
        width: 26,
        height: 26,
        'border-width': 1,
        'border-color': colors.outline,
      },
    },
    {
      selector: 'node.show-label',
      style: nodeLabelStyle,
    },
    {
      selector: 'node.hover',
      style: {
        'border-width': 2,
        'border-color': colors.selected,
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
        width: 1.25,
        'line-color': colors.edge,
        'target-arrow-color': colors.edge,
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
        'arrow-scale': 0.75,
      },
    },
    {
      selector: 'edge.show-label',
      style: {
        ...edgeLabelStyle,
        width: 2,
        'line-color': colors.edgeHover,
        'target-arrow-color': colors.edgeHover,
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

function clampFitZoom() {
  if (!cy) {
    return
  }
  if (cy.zoom() > MAX_FIT_ZOOM) {
    cy.zoom(MAX_FIT_ZOOM)
    cy.center()
  }
}

// "Labels" draws labels on the canvas, except for the hovered/selected node,
// which keeps the crisp DOM label overlay.
function syncShowLabels() {
  if (!cy) {
    return
  }
  cy.nodes().toggleClass('show-label', showLabels.value)
  if (!showLabels.value) {
    return
  }
  for (const key of [props.selectedKey, hoveredKey.value]) {
    if (key) {
      cy.getElementById(key).removeClass('show-label')
    }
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
  hoveredKey.value = null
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
  clampFitZoom()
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
  cy.on('mouseover', 'node', (evt) => {
    hoveredKey.value = evt.target.id()
    evt.target.addClass('hover')
    if (showLabels.value) {
      evt.target.removeClass('show-label')
    }
    el.style.cursor = 'pointer'
    bumpOverlay()
  })
  cy.on('mouseout', 'node', (evt) => {
    if (hoveredKey.value === evt.target.id()) {
      hoveredKey.value = null
    }
    evt.target.removeClass('hover')
    if (showLabels.value && evt.target.id() !== props.selectedKey) {
      evt.target.addClass('show-label')
    }
    el.style.cursor = ''
    bumpOverlay()
  })
  cy.on('mouseover', 'edge', (evt) => {
    evt.target.addClass('show-label')
    el.style.cursor = 'pointer'
  })
  cy.on('mouseout', 'edge', (evt) => {
    evt.target.removeClass('show-label')
    el.style.cursor = ''
  })
  cy.on('viewport', bumpOverlay)
  cy.on('position', 'node', bumpOverlay)
  applySelection()
  syncShowLabels()
  bumpOverlay()
}

function toggleLabels() {
  showLabels.value = !showLabels.value
  syncShowLabels()
  bumpOverlay()
}

function handleCanvasLeave() {
  hoveredKey.value = null
  cy?.nodes().removeClass('hover')
  cy?.edges().removeClass('show-label')
  syncShowLabels()
  if (container.value) {
    container.value.style.cursor = ''
  }
  bumpOverlay()
}

function fit() {
  cy?.fit(undefined, 30)
  clampFitZoom()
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
  () => {
    applySelection()
    syncShowLabels()
    bumpOverlay()
  },
)
watch(resolvedTheme, () => {
  cy?.style(buildStyles())
})
watch(
  () => props.layout,
  (name) => {
    if (cy) {
      cy.layout(layoutOptions(name)).run()
      clampFitZoom()
      bumpOverlay()
    }
  },
)
let resizeObserver: ResizeObserver | null = null
onMounted(() => {
  createCy()
  container.value?.addEventListener('mouseleave', handleCanvasLeave)
  if (typeof ResizeObserver !== 'undefined' && wrap.value) {
    resizeObserver = new ResizeObserver(() => {
      if (!cy) {
        return
      }
      cy.resize()
      cy.fit(undefined, 30)
      clampFitZoom()
      bumpOverlay()
    })
    resizeObserver.observe(wrap.value)
  }
})
onBeforeUnmount(() => {
  container.value?.removeEventListener('mouseleave', handleCanvasLeave)
  resizeObserver?.disconnect()
  resizeObserver = null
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
      <button
        type="button"
        class="btn toggle-btn"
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
    <p v-if="clippedCount > 0" class="graph-warning" role="status">
      Showing the first {{ MAX_NODES }} of {{ nodes.length }} nodes.
    </p>
    <p v-if="!nodes.length" class="hint graph-empty">No vertices or edges to plot.</p>
    <div v-show="nodes.length" ref="wrap" class="graph-canvas-wrap">
      <div ref="container" class="graph-canvas"></div>
      <div
        v-if="labelOverlay"
        class="graph-label"
        :class="{ above: labelOverlay.above, selected: labelOverlay.selected }"
        :style="{ left: labelOverlay.x + 'px', top: labelOverlay.y + 'px' }"
      >
        {{ labelOverlay.text }}
      </div>
    </div>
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

.toggle-btn.active {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--fg);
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

.graph-canvas-wrap {
  position: relative;
  flex: 1;
  min-height: 360px;
  display: flex;
}

.graph-canvas {
  flex: 1;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background:
    radial-gradient(circle, var(--border) 1px, transparent 1px) 0 0 / 18px 18px,
    var(--bg-panel);
  overflow: hidden;
}

.graph-label {
  position: absolute;
  z-index: 2;
  transform: translate(-50%, 0);
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-panel);
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  line-height: 1.35;
  pointer-events: none;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}

.graph-label.above {
  transform: translate(-50%, -100%);
}

.graph-label.selected {
  border-color: var(--accent);
}
</style>
