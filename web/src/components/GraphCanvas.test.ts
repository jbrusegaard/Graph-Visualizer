import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import GraphCanvas from './GraphCanvas.vue'
import type { Edge, Vertex } from '../api/types'

const mocks = vi.hoisted(() => ({ created: [] as any[] }))

vi.mock('cytoscape', () => {
  const fn: any = vi.fn((opts: any) => {
    mocks.created.push(opts)
    return {
      on: vi.fn(),
      destroy: vi.fn(),
      elements: vi.fn(() => ({ unselect: vi.fn() })),
      getElementById: vi.fn(() => ({ select: vi.fn() })),
      fit: vi.fn(),
      layout: vi.fn(() => ({ run: vi.fn() })),
    }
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
    expect(wrapper.text()).toContain('No nodes')
  })
})
