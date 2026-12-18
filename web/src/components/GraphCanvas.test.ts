import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import GraphCanvas from './GraphCanvas.vue'
import type { Edge, Vertex } from '../api/types'
import { resolvedTheme } from '../theme'

const mocks = vi.hoisted(() => ({ created: [] as any[], instances: [] as any[] }))
const handlers: Record<string, (evt: any) => void> = {}

vi.mock('cytoscape', () => {
  const fn: any = vi.fn((opts: any) => {
    mocks.created.push(opts)
    const instance = {
      on: vi.fn((event: string, selector: string, cb: (evt: any) => void) => {
        handlers[`${event}:${selector}`] = cb
      }),
      destroy: vi.fn(),
      elements: vi.fn(() => ({ unselect: vi.fn() })),
      getElementById: vi.fn(() => ({ select: vi.fn() })),
      fit: vi.fn(),
      layout: vi.fn(() => ({ run: vi.fn() })),
      style: vi.fn(),
    }
    mocks.instances.push(instance)
    return instance
  })
  fn.use = vi.fn()
  return { default: fn }
})

vi.mock('cytoscape-fcose', () => ({ default: {} }))

const alice: Vertex = {
  id: { type: 'string', value: 'alice' },
  label: 'gvperson',
  props: { name: [{ type: 'scalar', scalar: { kind: 'string', value: 'Alice' } }] },
}

const bob: Vertex = {
  id: { type: 'string', value: 'bob' },
  label: 'gvperson',
  props: { name: [{ type: 'scalar', scalar: { kind: 'string', value: 'Bob' } }] },
}

const edge: Edge = {
  id: { type: 'string', value: 'k1' },
  label: 'gvknows',
  outV: alice.id,
  inV: bob.id,
}

describe('GraphCanvas', () => {
  it('builds cytoscape elements from nodes and edges', () => {
    mocks.created.length = 0
    mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    expect(mocks.created).toHaveLength(1)
    const elements = mocks.created[0].elements as any[]
    const ids = elements.map((e) => e.data.id)
    expect(ids).toContain('string:alice')
    expect(ids).toContain('string:bob')
    expect(ids).toContain('edge:string:k1')
    const node = elements.find((e) => e.data.id === 'string:alice')
    expect(node.data.label).toBe('Alice')
    expect(node.data.color).toBeTruthy()
    const edgeEl = elements.find((e) => e.data.source)
    expect(edgeEl.data.source).toBe('string:alice')
    expect(edgeEl.data.target).toBe('string:bob')
    expect(edgeEl.data.label).toBe('gvknows')
  })

  it('shows the legend with label counts and total node count', () => {
    mocks.created.length = 0
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    const text = wrapper.text()
    expect(text).toContain('gvperson')
    expect(text).toContain('2 nodes')
  })

  it('shows an empty state without nodes', () => {
    mocks.created.length = 0
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [], edges: [], selectedKey: null, layout: 'fcose' },
    })
    expect(wrapper.text()).toContain('No vertices or edges')
  })

  it('emits select-edge when an edge is tapped', () => {
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    handlers['tap:edge']({ target: { id: () => 'edge:string:k1' } })
    expect(wrapper.emitted('select-edge')?.[0]?.[0]).toEqual(edge)
  })

  it('caps rendered nodes at 500 and warns when clipping', () => {
    mocks.created.length = 0
    const nodes: Vertex[] = Array.from({ length: 502 }, (_, i) => ({
      id: { type: 'string', value: `n${i}` },
      label: 'gvperson',
      props: {},
    }))
    const edges: Edge[] = [
      {
        id: { type: 'string', value: 'e1' },
        label: 'gvknows',
        outV: { type: 'string', value: 'n0' },
        inV: { type: 'string', value: 'n1' },
      },
      {
        id: { type: 'string', value: 'e2' },
        label: 'gvknows',
        outV: { type: 'string', value: 'n0' },
        inV: { type: 'string', value: 'n501' },
      },
    ]
    const wrapper = mount(GraphCanvas, {
      props: { nodes, edges, selectedKey: null, layout: 'fcose' },
    })
    const elements = mocks.created[0].elements as any[]
    const nodeEls = elements.filter((e) => !e.data.source)
    const edgeEls = elements.filter((e) => e.data.source)
    expect(nodeEls).toHaveLength(500)
    expect(edgeEls).toHaveLength(1)
    expect(wrapper.text()).toContain('502')
    expect(wrapper.text()).toContain('500')
  })

  it('updates graph styles without recreating the graph when the theme changes', async () => {
    mocks.created.length = 0
    mocks.instances.length = 0
    resolvedTheme.value = 'light'
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    const instance = mocks.instances[0]
    const elements = mocks.created[0].elements
    instance.style.mockClear()
    instance.elements.mockClear()
    instance.destroy.mockClear()
    instance.layout.mockClear()

    resolvedTheme.value = 'dark'
    await nextTick()

    expect(mocks.created).toHaveLength(1)
    expect(mocks.created[0].elements).toBe(elements)
    expect(instance.style).toHaveBeenCalledTimes(1)
    expect(instance.elements).not.toHaveBeenCalled()
    expect(instance.destroy).not.toHaveBeenCalled()
    expect(instance.layout).not.toHaveBeenCalled()

    const styles = instance.style.mock.calls[0][0] as any[]
    const node = styles.find((style) => style.selector === 'node')
    const selected = styles.find((style) => style.selector === 'node:selected')
    const edgeStyle = styles.find((style) => style.selector === 'edge')
    const edgeLabel = styles.find((style) => style.selector === 'edge.show-label')
    expect(node.style).toMatchObject({
      color: '#e4e9ee',
      'text-outline-color': '#101418',
      'border-color': '#101418',
    })
    expect(selected.style['border-color']).toBe('#2dd4bf')
    expect(edgeStyle.style).toMatchObject({
      'line-color': '#6b7885',
      'target-arrow-color': '#6b7885',
    })
    expect(edgeLabel.style).toMatchObject({
      color: '#e4e9ee',
      'text-background-color': '#171c21',
    })

    wrapper.unmount()
    resolvedTheme.value = 'light'
  })
})
