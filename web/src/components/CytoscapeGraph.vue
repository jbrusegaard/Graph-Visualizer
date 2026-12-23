<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import cytoscape from 'cytoscape'
import type { Edge, Vertex } from '../api/types'
import { displayName } from '../display'
import { idKey } from '../id'
import { graphThemeColors } from '../graphTheme'
import { labelColor } from '../colors'
import { resolvedTheme } from '../theme'
import {
  buildGraphElements,
  graphLabel,
  visibleGraphNodes,
  type GraphLayout,
} from '../graphModel'
import { ensureFcose, layoutOptions } from '../graphLayout'

defineOptions({ name: 'CytoscapeGraph' })

const props = defineProps<{
  nodes: Vertex[]
  edges: Edge[]
  selectedKey: string | null
  layout: GraphLayout
  showLabels: boolean
}>()

const emit = defineEmits<{
  (e: 'select', vertex: Vertex): void
  (e: 'select-edge', edge: Edge): void
  (e: 'expand', vertex: Vertex): void
}>()

const container = ref<HTMLDivElement | null>(null)
const wrap = ref<HTMLDivElement | null>(null)
let cy: cytoscape.Core | null = null
const nodeByKey = new Map<string, Vertex>()
const hoveredKey = ref<string | null>(null)
const overlayTick = ref(0)

const MAX_FIT_ZOOM = 1.25
const NODE_LABEL_FONT = 11
const visibleNodes = computed(() => visibleGraphNodes(props.nodes))
const labelSignature = computed(() =>
  props.nodes
    .map((node) => `${idKey(node.id)}:${graphLabel(displayName(node.props, node.id))}`)
    .join('\n'),
)

function bumpOverlay() {
  overlayTick.value++
}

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
        'border-width': 2,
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
        'line-color': 'data(color)',
        'target-arrow-color': 'data(color)',
      },
    },
  ] as unknown as cytoscape.StylesheetJson
}

function updateElementColors() {
  if (!cy) {
    return
  }
  const theme = resolvedTheme.value
  cy.nodes().forEach((node) => {
    const vertex = nodeByKey.get(node.id())
    if (vertex) {
      node.data('color', labelColor(vertex.label, theme))
    }
  })
  cy.edges().forEach((edge) => {
    const sourceVertex = nodeByKey.get(edge.source().id())
    if (sourceVertex) {
      edge.data('color', labelColor(sourceVertex.label, theme))
    }
  })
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

function syncShowLabels() {
  if (!cy) {
    return
  }
  cy.nodes().toggleClass('show-label', props.showLabels)
  if (!props.showLabels) {
    return
  }
  for (const key of [props.selectedKey, hoveredKey.value]) {
    if (key) {
      cy.getElementById(key).removeClass('show-label')
    }
  }
}

function syncLabels() {
  if (!cy) {
    return
  }
  for (const node of visibleNodes.value) {
    const key = idKey(node.id)
    const vertex = nodeByKey.get(key)
    if (vertex) {
      cy.getElementById(key).data('label', graphLabel(displayName(vertex.props, vertex.id)))
    }
  }
  bumpOverlay()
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
  for (const node of visibleNodes.value) {
    nodeByKey.set(idKey(node.id), node)
  }
  for (const edge of props.edges) {
    edgeByKey.set(`edge:${idKey(edge.id)}`, edge)
  }
  const elements = buildGraphElements(props.nodes, props.edges, resolvedTheme.value).map((data) => ({ data }))
  cy = cytoscape({
    container: el,
    elements,
    style: buildStyles(),
    layout: layoutOptions(props.layout),
  })
  ;(el as unknown as { __cy?: cytoscape.Core }).__cy = cy
  clampFitZoom()
  cy.on('tap', 'node', (evt) => {
    const vertex = nodeByKey.get(evt.target.id())
    if (vertex) {
      emit('select', vertex)
    }
  })
  cy.on('dbltap', 'node', (evt) => {
    const vertex = nodeByKey.get(evt.target.id())
    if (vertex) {
      emit('expand', vertex)
    }
  })
  cy.on('tap', 'edge', (evt) => {
    const edge = edgeByKey.get(evt.target.id())
    if (edge) {
      emit('select-edge', edge)
    }
  })
  cy.on('mouseover', 'node', (evt) => {
    hoveredKey.value = evt.target.id()
    evt.target.addClass('hover')
    if (props.showLabels) {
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
    if (props.showLabels && evt.target.id() !== props.selectedKey) {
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

defineExpose({ fit })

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
watch(
  () => props.showLabels,
  () => {
    syncShowLabels()
    bumpOverlay()
  },
)
watch(labelSignature, syncLabels)
watch(resolvedTheme, () => {
  updateElementColors()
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
  <div v-show="visibleNodes.length" ref="wrap" class="graph-canvas-wrap">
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
</template>

<style scoped>
.graph-canvas-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 260px;
  display: flex;
}

.graph-canvas {
  flex: 1;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 2px;
  background:
    radial-gradient(circle, var(--paper-dot) 0.8px, transparent 0.9px) 0 0 / 15px 15px,
    var(--bg-panel);
  overflow: hidden;
  box-shadow: inset 0 0 0 6px var(--bg-panel);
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
  border-radius: 3px;
  background: var(--bg-panel);
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  line-height: 1.35;
  pointer-events: none;
  box-shadow: var(--shadow-sm);
}

.graph-label.above {
  transform: translate(-50%, -100%);
}

.graph-label.selected {
  border-color: var(--rust);
}
</style>
