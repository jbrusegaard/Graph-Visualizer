<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Edge, Vertex } from '../api/types'
import { displayName } from '../display'
import { idKey } from '../id'
import { labelColor } from '../colors'
import { graphThemeColors } from '../graphTheme'
import { resolvedTheme } from '../theme'
import {
  buildGraphElements,
  graphLabel,
  visibleGraphNodes,
  type GraphLayout,
} from '../graphModel'
import { computeLayoutPositions } from '../graphLayout'

defineOptions({ name: 'ThreeGraph' })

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
  (e: 'fallback', message: string): void
}>()

const container = ref<HTMLDivElement | null>(null)
const wrap = ref<HTMLDivElement | null>(null)
const hoveredKey = ref<string | null>(null)
const hoveredEdgeKey = ref<string | null>(null)
const overlayTick = ref(0)

const nodeObjects = new Map<string, THREE.Mesh>()
const edgeObjects = new Map<string, THREE.Mesh>()
const nodeByKey = new Map<string, Vertex>()
const edgeByKey = new Map<string, Edge>()
const worldByKey = new Map<string, THREE.Vector3>()
let nodePickObjects: THREE.Object3D[] = []
let edgePickObjects: THREE.Object3D[] = []

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let controls: OrbitControls | null = null
let graphGroup: THREE.Group | null = null
let ambientLight: THREE.AmbientLight | null = null
let directionalLight: THREE.DirectionalLight | null = null
let glowTexture: THREE.DataTexture | null = null
let raycaster: THREE.Raycaster | null = null
let animationFrame = 0
let resizeObserver: ResizeObserver | null = null
let pointerStart: { x: number; y: number } | null = null
let pointerMoved = false
const target = new THREE.Vector3()

const visibleNodes = computed(() => visibleGraphNodes(props.nodes))

function bumpOverlay() {
  overlayTick.value++
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function makeGlowTexture(): THREE.DataTexture {
  const size = 64
  const data = new Uint8Array(size * size * 4)
  const center = (size - 1) / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x - center, y - center) / center
      const alpha = Math.max(0, 1 - distance) ** 2
      const offset = (y * size + x) * 4
      data[offset] = 255
      data[offset + 1] = 255
      data[offset + 2] = 255
      data[offset + 3] = Math.round(alpha * 255)
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

function depthFor(key: string): number {
  let hash = 0
  for (let index = 0; index < key.length; index++) {
    hash = (hash * 31 + key.charCodeAt(index)) | 0
  }
  return ((Math.abs(hash) % 9) - 4) * 0.12
}

function clearGraph() {
  if (!scene || !graphGroup) {
    return
  }
  scene.remove(graphGroup)
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  graphGroup.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (mesh.geometry) {
      geometries.add(mesh.geometry)
    }
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(material)) {
      material.forEach((item) => materials.add(item))
    } else if (material) {
      materials.add(material)
    }
  })
  geometries.forEach((geometry) => geometry.dispose())
  materials.forEach((material) => material.dispose())
  graphGroup = null
  nodeObjects.clear()
  edgeObjects.clear()
  worldByKey.clear()
  nodePickObjects = []
  edgePickObjects = []
}

function updateLighting() {
  const dark = resolvedTheme.value === 'dark'
  if (ambientLight) {
    ambientLight.intensity = dark ? 0.72 : 1.15
  }
  if (directionalLight) {
    directionalLight.intensity = dark ? 1.8 : 1.35
  }
}

function buildScene(preservePositions = false) {
  if (!scene || !camera || !renderer) {
    return
  }
  const previousWorld = preservePositions ? new Map(worldByKey) : new Map<string, THREE.Vector3>()
  clearGraph()
  updateLighting()
  nodeByKey.clear()
  edgeByKey.clear()
  for (const node of visibleNodes.value) {
    nodeByKey.set(idKey(node.id), node)
  }
  for (const edge of props.edges) {
    edgeByKey.set(`edge:${idKey(edge.id)}`, edge)
  }

  const elements = buildGraphElements(props.nodes, props.edges, resolvedTheme.value)
  const positions = computeLayoutPositions(elements, props.layout)
  const xs = [...positions.values()].map((position) => position.x)
  const ys = [...positions.values()].map((position) => position.y)
  const minX = xs.length ? Math.min(...xs) : 0
  const maxX = xs.length ? Math.max(...xs) : 0
  const minY = ys.length ? Math.min(...ys) : 0
  const maxY = ys.length ? Math.max(...ys) : 0
  const centerX = (minX + maxX) / 2
  const centerY = (minY + maxY) / 2
  const span = Math.max(maxX - minX, maxY - minY, 1)
  const scale = Math.min(2, 12 / span)
  const dark = resolvedTheme.value === 'dark'
  const colors = graphThemeColors(resolvedTheme.value)

  graphGroup = new THREE.Group()
  scene.add(graphGroup)
  const nodeGeometry = new THREE.SphereGeometry(0.42, 24, 16)

  for (const element of elements) {
    if (element.kind !== 'vertex') {
      continue
    }
    const position = positions.get(element.id) ?? { x: 0, y: 0 }
    const previous = previousWorld.get(element.id)
    const world = previous
      ? previous.clone()
      : new THREE.Vector3(
          (position.x - centerX) * scale,
          -(position.y - centerY) * scale,
          depthFor(element.id),
        )
    worldByKey.set(element.id, world)
    const vertex = nodeByKey.get(element.id)
    const color = new THREE.Color(element.color ?? labelColor(vertex?.label ?? '', resolvedTheme.value))
    const material = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: dark ? 0.62 : 0.36,
      roughness: 0.32,
      metalness: 0.18,
    })
    const mesh = new THREE.Mesh(nodeGeometry, material)
    mesh.position.copy(world)
    mesh.userData = {
      kind: 'node',
      key: element.id,
      vertex,
      selected: false,
      baseEmissive: material.emissiveIntensity,
    }
    const glowMaterial = new THREE.SpriteMaterial({
      map: glowTexture,
      color,
      transparent: true,
      opacity: dark ? 0.55 : 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const glow = new THREE.Sprite(glowMaterial)
    glow.position.copy(world)
    glow.scale.set(2.1, 2.1, 2.1)
    glow.userData = { kind: 'glow', key: element.id }
    mesh.userData.glow = glow
    graphGroup.add(glow)
    graphGroup.add(mesh)
    nodeObjects.set(element.id, mesh)
    nodePickObjects.push(mesh)
  }

  for (const element of elements) {
    if (!element.source || !element.target) {
      continue
    }
    const start = worldByKey.get(element.source)
    const end = worldByKey.get(element.target)
    if (!start || !end) {
      continue
    }
    const edge = edgeByKey.get(element.id)
    const color = new THREE.Color(element.color ?? colors.edge)
    const direction = end.clone().sub(start)
    const length = direction.length()
    if (length < 0.001) {
      continue
    }
    const geometry = new THREE.TubeGeometry(new THREE.LineCurve3(start, end), 1, 0.045, 8, false)
    const material = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: dark ? 0.28 : 0.16,
      roughness: 0.45,
      metalness: 0.12,
      transparent: true,
      opacity: dark ? 0.82 : 0.72,
    })
    const edgeMesh = new THREE.Mesh(geometry, material)
    const midpoint = start.clone().add(end).multiplyScalar(0.5)
    edgeMesh.userData = { kind: 'edge', key: element.id, edge, midpoint, baseColor: color }
    graphGroup.add(edgeMesh)
    edgeObjects.set(element.id, edgeMesh)
    edgePickObjects.push(edgeMesh)

    if (length > 0.8) {
      const arrowMaterial = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: dark ? 0.3 : 0.15,
        roughness: 0.4,
      })
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.38, 10), arrowMaterial)
      const unit = direction.clone().normalize()
      arrow.position.copy(end.clone().addScaledVector(unit, -0.42))
      arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), unit)
      arrow.userData = { kind: 'edge', key: element.id, edge, baseColor: color }
      graphGroup.add(arrow)
      edgePickObjects.push(arrow)
    }
  }
  applySelection()
  applyEdgeHighlight()
}

function applySelection() {
  const dark = resolvedTheme.value === 'dark'
  for (const [key, mesh] of nodeObjects) {
    const selected = key === props.selectedKey
    const hovered = key === hoveredKey.value
    mesh.userData.selected = selected
    mesh.scale.setScalar(selected ? 1.18 : hovered ? 1.1 : 1)
    const material = mesh.material as THREE.MeshStandardMaterial
    material.emissiveIntensity = selected ? 0.95 : hovered ? 0.7 : dark ? 0.62 : 0.36
    const glow = mesh.userData.glow as THREE.Sprite | undefined
    if (glow) {
      const glowMaterial = glow.material as THREE.SpriteMaterial
      glowMaterial.opacity = selected ? 0.85 : hovered ? 0.65 : dark ? 0.55 : 0.35
    }
  }
}

function applyEdgeHighlight() {
  const colors = graphThemeColors(resolvedTheme.value)
  for (const [key, edgeMesh] of edgeObjects) {
    const material = edgeMesh.material as THREE.MeshStandardMaterial
    const hovered = key === hoveredEdgeKey.value
    material.opacity = hovered ? 1 : resolvedTheme.value === 'dark' ? 0.82 : 0.72
    if (hovered) {
      material.color.set(colors.edgeHover)
    } else if (edgeMesh.userData.baseColor instanceof THREE.Color) {
      material.color.copy(edgeMesh.userData.baseColor)
    }
  }
}

function project(position: THREE.Vector3): { x: number; y: number } | null {
  if (!camera || !container.value) {
    return null
  }
  camera.updateMatrixWorld()
  const vector = position.clone().project(camera)
  if (vector.z < -1 || vector.z > 1) {
    return null
  }
  const width = container.value.clientWidth || 800
  const height = container.value.clientHeight || 600
  return {
    x: (vector.x * 0.5 + 0.5) * width,
    y: (-vector.y * 0.5 + 0.5) * height,
  }
}

const labelItems = computed(() => {
  overlayTick.value
  if (!camera || !container.value || !scene) {
    return []
  }
  const activeKey = hoveredKey.value ?? props.selectedKey
  const keys = props.showLabels ? [...nodeObjects.keys()] : activeKey ? [activeKey] : []
  return keys.flatMap((key) => {
    const mesh = nodeObjects.get(key)
    const vertex = nodeByKey.get(key) ?? mesh?.userData.vertex
    if (!mesh || !vertex) {
      return []
    }
    const point = project(mesh.position)
    if (!point) {
      return []
    }
    return [{
      key,
      text: graphLabel(displayName(vertex.props, vertex.id)),
      x: point.x,
      y: point.y + 18,
      above: point.y < 42,
      selected: key === props.selectedKey,
    }]
  })
})

const edgeLabel = computed(() => {
  overlayTick.value
  if (!hoveredEdgeKey.value || !camera || !container.value) {
    return null
  }
  const line = edgeObjects.get(hoveredEdgeKey.value)
  const edge = line?.userData.edge as Edge | undefined
  const midpoint = line?.userData.midpoint as THREE.Vector3 | undefined
  if (!line || !edge || !midpoint) {
    return null
  }
  const point = project(midpoint)
  if (!point) {
    return null
  }
  return { text: graphLabel(edge.label), x: point.x, y: point.y - 12, above: point.y < 42 }
})

function pickAt(event: PointerEvent): { node?: THREE.Mesh; edge?: THREE.Mesh } {
  if (!container.value || !camera || !raycaster) {
    return {}
  }
  const rect = container.value.getBoundingClientRect()
  const x = rect.width ? ((event.clientX - rect.left) / rect.width) * 2 - 1 : 0
  const y = rect.height ? -((event.clientY - rect.top) / rect.height) * 2 + 1 : 0
  raycaster.setFromCamera(new THREE.Vector2(x, y), camera)
  const hits = [
    ...raycaster.intersectObjects(nodePickObjects, false),
    ...raycaster.intersectObjects(edgePickObjects, false),
  ].sort((a, b) =>
    (a.distance ?? Number.MAX_SAFE_INTEGER) - (b.distance ?? Number.MAX_SAFE_INTEGER),
  )
  const first = hits[0]
  if (!first) {
    return {}
  }
  if (first.object.userData.kind === 'edge') {
    return { edge: first.object as THREE.Mesh }
  }
  return { node: first.object as THREE.Mesh }
}

function updateHover(event: PointerEvent) {
  const picked = pickAt(event)
  const nodeKey = picked.node?.userData.key ?? null
  const edgeKey = picked.edge?.userData.key ?? null
  if (hoveredKey.value !== nodeKey || hoveredEdgeKey.value !== edgeKey) {
    hoveredKey.value = nodeKey
    hoveredEdgeKey.value = edgeKey
    applySelection()
    applyEdgeHighlight()
    bumpOverlay()
  }
  if (container.value) {
    container.value.style.cursor = nodeKey || edgeKey ? 'pointer' : ''
  }
}

function handlePointerDown(event: PointerEvent) {
  pointerStart = { x: event.clientX, y: event.clientY }
  pointerMoved = false
}

function handlePointerMove(event: PointerEvent) {
  if (pointerStart && Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5) {
    pointerMoved = true
  }
  updateHover(event)
}

function handlePointerUp(event: PointerEvent) {
  if (!pointerStart) {
    return
  }
  const moved = pointerMoved || Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5
  pointerStart = null
  pointerMoved = false
  if (moved) {
    return
  }
  const picked = pickAt(event)
  if (picked.node?.userData.vertex) {
    emit('select', picked.node.userData.vertex as Vertex)
  } else if (picked.edge?.userData.edge) {
    emit('select-edge', picked.edge.userData.edge as Edge)
  }
}

function handleDoubleClick(event: MouseEvent) {
  const picked = pickAt(event as unknown as PointerEvent)
  if (picked.node?.userData.vertex) {
    emit('expand', picked.node.userData.vertex as Vertex)
  }
}

function handlePointerLeave() {
  pointerStart = null
  pointerMoved = false
  hoveredKey.value = null
  hoveredEdgeKey.value = null
  applySelection()
  applyEdgeHighlight()
  if (container.value) {
    container.value.style.cursor = ''
  }
  bumpOverlay()
}

function fit() {
  if (!camera || !controls || !worldByKey.size) {
    return
  }
  const points = [...worldByKey.values()]
  const box = new THREE.Box3().setFromPoints(points)
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const radius = Math.max(size.length() / 2, 0.5)
  const verticalFov = THREE.MathUtils.degToRad(camera.fov)
  const aspect = camera.aspect > 0 ? camera.aspect : 1
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * aspect)
  const limitingFov = Math.min(verticalFov, horizontalFov)
  const distance = Math.max(8, (radius / Math.sin(limitingFov / 2)) * 1.15)
  const direction = camera.position.clone().sub(target)
  if (direction.length() === 0) {
    direction.set(0, 0, 1)
  }
  direction.normalize()
  target.copy(center)
  controls.target.copy(target)
  camera.position.copy(center).addScaledVector(direction, distance)
  camera.far = Math.max(camera.far, distance * 4)
  camera.updateProjectionMatrix()
  camera.lookAt(target)
  camera.updateMatrixWorld()
  controls.update()
  bumpOverlay()
}

function resize() {
  if (!renderer || !camera || !container.value) {
    return
  }
  const width = container.value.clientWidth || 800
  const height = container.value.clientHeight || 600
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  renderer.setSize(width, height)
  fit()
}

function animate() {
  if (!renderer || !scene || !camera) {
    return
  }
  animationFrame = requestAnimationFrame(animate)
  controls?.update()
  renderer.render(scene, camera)
}

function cleanup() {
  if (animationFrame) {
    cancelAnimationFrame(animationFrame)
    animationFrame = 0
  }
  resizeObserver?.disconnect()
  resizeObserver = null
  controls?.dispose()
  controls = null
  clearGraph()
  glowTexture?.dispose()
  glowTexture = null
  renderer?.dispose()
  renderer?.domElement.remove()
  renderer = null
  scene = null
  camera = null
  ambientLight = null
  directionalLight = null
  raycaster = null
  pointerStart = null
  if (container.value) {
    container.value.removeEventListener('pointerdown', handlePointerDown)
    container.value.removeEventListener('pointermove', handlePointerMove)
    container.value.removeEventListener('pointerup', handlePointerUp)
    container.value.removeEventListener('pointerleave', handlePointerLeave)
    container.value.removeEventListener('dblclick', handleDoubleClick)
    delete (container.value as unknown as { __three?: unknown }).__three
  }
}

function handleFailure(error: unknown) {
  const message = errorMessage(error)
  cleanup()
  emit('fallback', `Three.js could not start: ${message}`)
}

function rebuildAndFit() {
  try {
    buildScene()
    applySelection()
    fit()
  } catch (error) {
    handleFailure(error)
  }
}

function initialize() {
  const el = container.value
  if (!el) {
    return
  }
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(el.clientWidth || 800, el.clientHeight || 600)
    renderer.setClearColor(0x000000, 0)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.1
    renderer.domElement.classList.add('three-webgl')
    el.appendChild(renderer.domElement)

    scene = new THREE.Scene()
    camera = new THREE.PerspectiveCamera(45, (el.clientWidth || 800) / (el.clientHeight || 600), 0.1, 2000)
    camera.position.set(0, 0, 20)
    controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.target.copy(target)
    controls.addEventListener('change', bumpOverlay)
    ambientLight = new THREE.AmbientLight(0xffffff, 1.15)
    directionalLight = new THREE.DirectionalLight(0xffffff, 1.35)
    directionalLight.position.set(4, 6, 8)
    scene.add(ambientLight)
    scene.add(directionalLight)
    glowTexture = makeGlowTexture()
    raycaster = new THREE.Raycaster()
    raycaster.params.Line.threshold = 0.15

    buildScene()
    fit()
    el.addEventListener('pointerdown', handlePointerDown)
    el.addEventListener('pointermove', handlePointerMove)
    el.addEventListener('pointerup', handlePointerUp)
    el.addEventListener('pointerleave', handlePointerLeave)
    el.addEventListener('dblclick', handleDoubleClick)
    ;(el as unknown as { __three?: unknown }).__three = { scene, camera, renderer, nodeObjects, edgeObjects }
    if (typeof ResizeObserver !== 'undefined' && wrap.value) {
      resizeObserver = new ResizeObserver(resize)
      resizeObserver.observe(wrap.value)
    }
    animate()
  } catch (error) {
    handleFailure(error)
  }
}

defineExpose({ fit })

watch(
  () => [props.nodes, props.edges],
  () => rebuildAndFit(),
)
watch(
  () => props.layout,
  () => rebuildAndFit(),
)
watch(
  () => props.selectedKey,
  () => {
    applySelection()
    bumpOverlay()
  },
)
watch(
  () => props.showLabels,
  () => bumpOverlay(),
)
watch(resolvedTheme, () => {
  try {
    buildScene(true)
    applySelection()
    bumpOverlay()
  } catch (error) {
    handleFailure(error)
  }
})

onMounted(initialize)
onBeforeUnmount(cleanup)
</script>

<template>
  <div class="three-graph">
    <div ref="wrap" class="graph-canvas-wrap three-canvas-wrap">
      <div
        ref="container"
        class="graph-canvas three-canvas"
        aria-label="Three.js graph canvas. Drag to orbit, scroll to zoom, and select nodes or edges."
      ></div>
      <div
        v-for="item in labelItems"
        :key="item.key"
        class="graph-label"
        :class="{ above: item.above, selected: item.selected }"
        :style="{ left: item.x + 'px', top: item.y + 'px' }"
      >
        {{ item.text }}
      </div>
      <div
        v-if="edgeLabel"
        class="graph-label edge-label"
        :class="{ above: edgeLabel.above }"
        :style="{ left: edgeLabel.x + 'px', top: edgeLabel.y + 'px' }"
      >
        {{ edgeLabel.text }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.three-graph {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
}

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

.three-canvas :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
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

.graph-label.selected,
.graph-label.edge-label {
  border-color: var(--rust);
}
</style>
