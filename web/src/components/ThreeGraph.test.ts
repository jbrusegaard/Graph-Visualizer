import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ThreeGraph from './ThreeGraph.vue'
import { resolvedTheme } from '../theme'
import { computeLayoutPositions } from '../graphLayout'
import type { Edge, Vertex } from '../api/types'

const threeMock = vi.hoisted(() => ({
  renderer: vi.fn(),
  controls: vi.fn(),
  raycaster: vi.fn(),
  pickKind: 'node' as 'node' | 'edge' | 'both' | 'none',
  nodeDistance: 1,
  edgeDistance: 0.5,
}))

vi.mock('three', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    WebGLRenderer: threeMock.renderer,
    Raycaster: threeMock.raycaster,
  }
})

vi.mock('three/addons/controls/OrbitControls.js', () => ({
  OrbitControls: threeMock.controls,
}))

vi.mock('../graphLayout', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    computeLayoutPositions: vi.fn(
      () =>
        new Map([
          ['string:alice', { x: 10, y: 20 }],
          ['string:bob', { x: 30, y: 40 }],
        ]),
    ),
  }
})

function scalar(value: string) {
  return [{ type: 'scalar' as const, scalar: { kind: 'string' as const, value } }]
}

const alice: Vertex = {
  id: { type: 'string', value: 'alice' },
  label: 'person',
  props: { name: scalar('Alice') },
}
const bob: Vertex = {
  id: { type: 'string', value: 'bob' },
  label: 'project',
  props: { title: scalar('Borealis') },
}
const edge: Edge = {
  id: { type: 'string', value: 'k1' },
  label: 'knows',
  outV: alice.id,
  inV: bob.id,
}

function rendererDouble() {
  return {
    domElement: document.createElement('canvas'),
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    setClearColor: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
    shadowMap: { enabled: false },
  }
}

function controlsDouble() {
  return {
    target: { set: vi.fn(), copy: vi.fn() },
    update: vi.fn(),
    dispose: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }
}

function mountGraph(overrides: Record<string, unknown> = {}) {
  return mount(ThreeGraph, {
    props: {
      nodes: [alice, bob],
      edges: [edge],
      selectedKey: null,
      layout: 'concentric',
      showLabels: false,
      ...overrides,
    },
  })
}

function debugScene(wrapper: any) {
  return (wrapper.find('.three-canvas').element as any).__three
}

beforeEach(() => {
  vi.mocked(computeLayoutPositions).mockReset()
  vi.mocked(computeLayoutPositions).mockImplementation(
    () =>
      new Map([
        ['string:alice', { x: 10, y: 20 }],
        ['string:bob', { x: 30, y: 40 }],
      ]),
  )
  threeMock.pickKind = 'node'
  threeMock.nodeDistance = 1
  threeMock.edgeDistance = 0.5
  threeMock.renderer.mockReset()
  threeMock.renderer.mockImplementation(rendererDouble)
  threeMock.controls.mockReset()
  threeMock.controls.mockImplementation(controlsDouble)
  threeMock.raycaster.mockReset()
  threeMock.raycaster.mockImplementation(function () {
    return {
      setFromCamera: vi.fn(),
      intersectObjects: vi.fn((objects: any[]) => {
        const object = threeMock.pickKind === 'both'
          ? objects[0]
          : objects.find((item) => item.userData?.kind === threeMock.pickKind)
        return object
          ? [{
              object,
              distance: object.userData?.kind === 'node' ? threeMock.nodeDistance : threeMock.edgeDistance,
            }]
          : []
      }),
      params: { Line: { threshold: 0.1 } },
    }
  })
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ThreeGraph', () => {
  it('creates node and edge scene objects from the shared graph model', () => {
    const wrapper = mountGraph()
    expect(wrapper.find('.three-canvas').exists()).toBe(true)
    const debug = debugScene(wrapper)
    expect(debug.nodeObjects.size).toBe(2)
    expect(debug.edgeObjects.size).toBe(1)
    expect([...debug.nodeObjects.keys()]).toEqual(['string:alice', 'string:bob'])
    expect(debug.scene.children.length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('emits select and expand for node pointer gestures', async () => {
    const wrapper = mountGraph()
    const canvas = wrapper.find('.three-canvas')
    await canvas.trigger('pointerdown', { clientX: 10, clientY: 10, button: 0 })
    await canvas.trigger('pointerup', { clientX: 10, clientY: 10, button: 0 })
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual(alice)
    await canvas.trigger('dblclick')
    expect(wrapper.emitted('expand')?.[0]?.[0]).toEqual(alice)
    wrapper.unmount()
  })

  it('emits select-edge for an edge pointer gesture', async () => {
    threeMock.pickKind = 'edge'
    const wrapper = mountGraph()
    const canvas = wrapper.find('.three-canvas')
    await canvas.trigger('pointerdown', { clientX: 10, clientY: 10, button: 0 })
    await canvas.trigger('pointerup', { clientX: 10, clientY: 10, button: 0 })
    expect(wrapper.emitted('select-edge')?.[0]?.[0]).toEqual(edge)
    wrapper.unmount()
  })

  it('picks the nearest overlapping node or edge', async () => {
    threeMock.pickKind = 'both'
    threeMock.nodeDistance = 1
    threeMock.edgeDistance = 0.25
    const wrapper = mountGraph()
    const canvas = wrapper.find('.three-canvas')
    await canvas.trigger('pointerdown', { clientX: 10, clientY: 10, button: 0 })
    await canvas.trigger('pointerup', { clientX: 10, clientY: 10, button: 0 })
    expect(wrapper.emitted('select-edge')?.[0]?.[0]).toEqual(edge)
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })

  it('shows all node labels only when showLabels is enabled', async () => {
    const wrapper = mountGraph({ showLabels: true })
    await nextTick()
    expect(wrapper.findAll('.graph-label')).toHaveLength(2)
    expect(wrapper.text()).toContain('Alice')
    expect(wrapper.text()).toContain('Borealis')
    await wrapper.setProps({ showLabels: false })
    expect(wrapper.findAll('.graph-label')).toHaveLength(0)
    wrapper.unmount()
  })

  it('shows an edge label on edge hover', async () => {
    threeMock.pickKind = 'edge'
    const wrapper = mountGraph()
    await wrapper.find('.three-canvas').trigger('pointermove', { clientX: 10, clientY: 10 })
    expect(wrapper.find('.graph-label.edge-label').text()).toBe('knows')
    wrapper.unmount()
  })

  it('reuses the scene for layout and selection updates', async () => {
    const wrapper = mountGraph()
    const scene = debugScene(wrapper).scene
    await wrapper.setProps({ layout: 'grid', selectedKey: 'string:alice' })
    expect(debugScene(wrapper).scene).toBe(scene)
    expect(debugScene(wrapper).nodeObjects.get('string:alice').userData.selected).toBe(true)
    wrapper.unmount()
  })

  it('uses volumetric edges and a visible node halo', () => {
    resolvedTheme.value = 'light'
    const wrapper = mountGraph()
    const debug = debugScene(wrapper)
    const edgeObject = debug.edgeObjects.get('edge:string:k1')
    expect(edgeObject.isMesh).toBe(true)
    expect(edgeObject.geometry.parameters.radius).toBeGreaterThan(0)
    const glow = debug.nodeObjects.get('string:alice').userData.glow
    expect(glow.material.opacity).toBeGreaterThan(0.3)
    wrapper.unmount()
  })

  it('emits fallback instead of throwing when WebGL initialization fails', async () => {
    threeMock.renderer.mockImplementation(() => {
      throw new Error('WebGL disabled')
    })
    const wrapper = mountGraph()
    await nextTick()
    expect(wrapper.emitted('fallback')?.[0]?.[0]).toContain('WebGL')
    wrapper.unmount()
  })

  it('does not emit selection after an orbit drag', async () => {
    const wrapper = mountGraph()
    const canvas = wrapper.find('.three-canvas')
    await canvas.trigger('pointerdown', { clientX: 10, clientY: 10, button: 0 })
    await canvas.trigger('pointermove', { clientX: 30, clientY: 30 })
    await canvas.trigger('pointerup', { clientX: 30, clientY: 30, button: 0 })
    expect(wrapper.emitted('select')).toBeUndefined()
    expect(wrapper.emitted('select-edge')).toBeUndefined()
    wrapper.unmount()
  })

  it('preserves positions, camera, and selection through theme changes', async () => {
    resolvedTheme.value = 'light'
    const wrapper = mountGraph({ selectedKey: 'string:alice' })
    const debug = debugScene(wrapper)
    const scene = debug.scene
    const initialPositions = new Map(
      [...debug.nodeObjects.entries()].map(([key, node]) => [key, node.position.clone()]),
    )
    const initialCamera = debug.camera.position.clone()
    vi.mocked(computeLayoutPositions).mockReturnValueOnce(
      new Map([
        ['string:alice', { x: 100, y: 200 }],
        ['string:bob', { x: 30, y: 40 }],
      ]),
    )
    resolvedTheme.value = 'dark'
    await nextTick()
    expect(debugScene(wrapper).scene).toBe(scene)
    for (const [key, node] of debugScene(wrapper).nodeObjects) {
      expect(node.position.equals(initialPositions.get(key))).toBe(true)
    }
    expect(debugScene(wrapper).camera.position.equals(initialCamera)).toBe(true)
    expect(debugScene(wrapper).nodeObjects.get('string:alice').userData.selected).toBe(true)
    wrapper.unmount()
    resolvedTheme.value = 'light'
  })

  it('fits all nodes within a narrow camera aspect', () => {
    resolvedTheme.value = 'light'
    const wrapper = mountGraph()
    const debug = debugScene(wrapper)
    debug.camera.aspect = 0.35
    debug.camera.updateProjectionMatrix()
    ;(wrapper.vm as any).fit()
    debug.camera.updateMatrixWorld()
    const points = [...debug.nodeObjects.values()].map((node) => node.position.clone().project(debug.camera))
    expect(points.every((point) => Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1)).toBe(true)
    wrapper.unmount()
  })

  it('caps scene nodes at 500 before creating objects', () => {
    const nodes = Array.from({ length: 502 }, (_, index) => ({
      ...alice,
      id: { type: 'string' as const, value: `n${index}` },
    }))
    const wrapper = mountGraph({ nodes })
    expect(debugScene(wrapper).nodeObjects.size).toBe(500)
    wrapper.unmount()
  })
})
