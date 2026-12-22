import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import GraphCanvas from './GraphCanvas.vue'
import type { Edge, Vertex } from '../api/types'
import { resolvedTheme } from '../theme'

const mocks = vi.hoisted(() => ({
  created: [] as any[],
  instances: [] as any[],
  labelUpdates: [] as Array<{ id: string; field: string; value: unknown }>,
}))
const handlers: Record<string, (evt: any) => void> = {}

vi.mock('cytoscape', () => {
  const fn: any = vi.fn((opts: any) => {
    mocks.created.push(opts)
    const nodeCollection = {
      addClass: vi.fn(),
      removeClass: vi.fn(),
      toggleClass: vi.fn(),
      forEach: vi.fn(),
    }
    const instance = {
      on: vi.fn((event: string, selector: string, cb: (evt: any) => void) => {
        handlers[`${event}:${selector}`] = cb
      }),
      destroy: vi.fn(),
      elements: vi.fn(() => ({ unselect: vi.fn() })),
      getElementById: vi.fn((id: string) => ({
        select: vi.fn(),
        addClass: vi.fn(),
        removeClass: vi.fn(),
        data: vi.fn((field: string, value: unknown) => {
          mocks.labelUpdates.push({ id, field, value })
        }),
        length: 1,
        renderedPosition: vi.fn(() => ({ x: 100, y: 100 })),
        renderedHeight: vi.fn(() => 32),
      })),
      nodes: vi.fn(() => nodeCollection),
      edges: vi.fn(() => ({ removeClass: vi.fn(), forEach: vi.fn() })),
      fit: vi.fn(),
      layout: vi.fn(() => ({ run: vi.fn() })),
      style: vi.fn(),
      zoom: vi.fn(() => 1),
      center: vi.fn(),
    }
    mocks.instances.push(instance)
    return instance
  })
  fn.use = vi.fn()
  return { default: fn }
})

vi.mock('cytoscape-fcose', () => ({ default: {} }))

const threeGraphMock = vi.hoisted(() => ({ fit: vi.fn() }))

vi.mock('./ThreeGraph.vue', () => ({
  default: {
    name: 'ThreeGraph',
    props: ['nodes', 'edges', 'selectedKey', 'layout', 'showLabels'],
    emits: ['select', 'select-edge', 'expand', 'fallback'],
    template: '<div class="three-graph-stub" />',
    methods: { fit: threeGraphMock.fit },
  },
}))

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

  it('reads the graph as a sentence and turns a selected vertex into its relationships', async () => {
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    expect(wrapper.get('.read-strip').text()).toContain('2 vertices')
    expect(wrapper.get('.read-strip').text()).toContain('1 edge in view.')

    await wrapper.setProps({ selectedKey: 'string:alice' })
    const strip = wrapper.get('.read-strip')
    expect(strip.text()).toContain('Alice')
    expect(strip.text()).toContain('Bob')
    expect(strip.get('.read-relation').text()).toBe('— gvknows →')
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
    const nodeLabel = styles.find((style) => style.selector === 'node.show-label')
    const selected = styles.find((style) => style.selector === 'node:selected')
    const edgeStyle = styles.find((style) => style.selector === 'edge')
    const edgeLabel = styles.find((style) => style.selector === 'edge.show-label')
    expect(node.style).toMatchObject({
      label: '',
      'border-width': 2,
      'border-color': '#161e19',
    })
    expect(nodeLabel.style).toMatchObject({
      label: 'data(label)',
      color: '#e9e3d4',
      'text-background-color': '#161e19',
      'text-border-color': '#34463a',
    })
    expect(selected.style).toMatchObject({
      'border-color': '#e08a5e',
    })
    expect(edgeStyle.style).toMatchObject({
      'line-color': '#5d7065',
      'target-arrow-color': '#5d7065',
    })
    expect(edgeLabel.style).toMatchObject({
      color: '#e9e3d4',
      'text-background-color': '#161e19',
      'line-color': 'data(color)',
      'target-arrow-color': 'data(color)',
    })

    wrapper.unmount()
    resolvedTheme.value = 'light'
  })

  it('keeps node labels hidden until hovered and shows them on hover', async () => {
    mocks.created.length = 0
    mocks.instances.length = 0
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    const styles = mocks.created[0].style as any[]
    const node = styles.find((style) => style.selector === 'node')
    const nodeLabel = styles.find((style) => style.selector === 'node.show-label')
    expect(node.style.label).toBe('')
    expect(nodeLabel.style.label).toBe('data(label)')
    expect(wrapper.find('.graph-label').exists()).toBe(false)

    const target = {
      id: () => 'string:alice',
      addClass: vi.fn(),
      removeClass: vi.fn(),
    }
    handlers['mouseover:node']({ target })
    expect(target.addClass).toHaveBeenCalledWith('hover')
    await nextTick()
    expect(wrapper.find('.graph-label').text()).toBe('Alice')
    handlers['mouseout:node']({ target })
    expect(target.removeClass).toHaveBeenCalledWith('hover')
    await nextTick()
    expect(wrapper.find('.graph-label').exists()).toBe(false)

    wrapper.unmount()
  })

  it('toggles labels for all nodes with the Labels button', async () => {
    mocks.created.length = 0
    mocks.instances.length = 0
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    const instance = mocks.instances[0]
    const toggleClass = instance.nodes().toggleClass
    const button = wrapper.get('button[title="Show labels on every node"]')
    expect(button.attributes('aria-pressed')).toBe('false')
    await button.trigger('click')
    expect(toggleClass).toHaveBeenCalledWith('show-label', true)
    expect(button.attributes('aria-pressed')).toBe('true')
    await button.trigger('click')
    expect(toggleClass).toHaveBeenLastCalledWith('show-label', false)
    expect(button.attributes('aria-pressed')).toBe('false')
    wrapper.unmount()
  })

  it('truncates long vertex labels for the canvas', () => {
    mocks.created.length = 0
    const longNode: Vertex = {
      id: { type: 'string', value: 'long' },
      label: 'gvperson',
      props: {
        name: [{ type: 'scalar', scalar: { kind: 'string', value: 'A very long\ndisplay name that would crowd the graph canvas' } }],
      },
    }
    mount(GraphCanvas, {
      props: { nodes: [longNode], edges: [], selectedKey: null, layout: 'fcose' },
    })
    const elements = mocks.created[0].elements as any[]
    const label = elements[0].data.label as string
    expect(label.length).toBeLessThanOrEqual(32)
    expect(label).not.toContain('\n')
    expect(label.endsWith('…')).toBe(true)
  })

  it('defaults to Cytoscape and exposes accessible renderer choices', () => {
    mocks.created.length = 0
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    const group = wrapper.get('[role="group"][aria-label="Graph renderer"]')
    const buttons = group.findAll('button')
    expect(buttons.map((button) => button.text())).toEqual(['Cytoscape', 'Three.js'])
    expect(buttons[0].attributes('aria-pressed')).toBe('true')
    expect(buttons[1].attributes('aria-pressed')).toBe('false')
    expect(wrapper.find('.graph-canvas').exists()).toBe(true)
    expect(wrapper.find('.three-graph-stub').exists()).toBe(false)
    wrapper.unmount()
  })

  it('preserves graph props and Labels state when switching renderers', async () => {
    mocks.created.length = 0
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: 'string:alice', layout: 'fcose' },
    })
    await wrapper.get('button[title="Show labels on every node"]').trigger('click')
    const threeButton = wrapper.findAll('button').find((button) => button.text() === 'Three.js')!
    await threeButton.trigger('click')
    const three = wrapper.findComponent({ name: 'ThreeGraph' })
    expect(three.props('nodes')).toEqual([alice, bob])
    expect(three.props('edges')).toEqual([edge])
    expect(three.props('selectedKey')).toBe('string:alice')
    expect(three.props('showLabels')).toBe(true)

    const cytoscapeButton = wrapper.findAll('button').find((button) => button.text() === 'Cytoscape')!
    await cytoscapeButton.trigger('click')
    expect(wrapper.findComponent({ name: 'CytoscapeGraph' }).props('showLabels')).toBe(true)
    wrapper.unmount()
  })

  it('delegates Fit to the active Three.js renderer', async () => {
    threeGraphMock.fit.mockClear()
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    const threeButton = wrapper.findAll('button').find((button) => button.text() === 'Three.js')!
    await threeButton.trigger('click')
    const fitButton = wrapper.findAll('button').find((button) => button.text() === 'Fit')!
    await fitButton.trigger('click')
    expect(threeGraphMock.fit).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('returns to Cytoscape with a status message when Three.js falls back', async () => {
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    const threeButton = wrapper.findAll('button').find((button) => button.text() === 'Three.js')!
    await threeButton.trigger('click')
    wrapper.findComponent({ name: 'ThreeGraph' }).vm.$emit('fallback', 'WebGL unavailable')
    await nextTick()
    expect(wrapper.find('.graph-canvas').exists()).toBe(true)
    expect(wrapper.text()).toContain('WebGL unavailable')
    const cytoscapeButton = wrapper.findAll('button').find((button) => button.text() === 'Cytoscape')!
    expect(cytoscapeButton.attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('clears fallback status and retries Three.js when reselected', async () => {
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
    })
    const threeButton = wrapper.findAll('button').find((button) => button.text() === 'Three.js')!
    await threeButton.trigger('click')
    wrapper.findComponent({ name: 'ThreeGraph' }).vm.$emit('fallback', 'WebGL unavailable')
    await nextTick()
    expect(wrapper.text()).toContain('WebGL unavailable')
    await threeButton.trigger('click')
    expect(wrapper.text()).not.toContain('WebGL unavailable')
    expect(wrapper.findComponent({ name: 'ThreeGraph' }).exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps the 500-node warning and cap when Three.js is active', async () => {
    const nodes = Array.from({ length: 502 }, (_, index) => ({
      ...alice,
      id: { type: 'string' as const, value: `n${index}` },
    }))
    const wrapper = mount(GraphCanvas, {
      props: { nodes, edges: [], selectedKey: null, layout: 'fcose' },
    })
    const threeButton = wrapper.findAll('button').find((button) => button.text() === 'Three.js')!
    await threeButton.trigger('click')
    expect(wrapper.findComponent({ name: 'ThreeGraph' }).props('nodes')).toHaveLength(500)
    expect(wrapper.text()).toContain('Showing the first 500 of 502 nodes')
    wrapper.unmount()
  })

  it('updates element colors on theme changes without recreating the graph', async () => {
    mocks.created.length = 0
    mocks.instances.length = 0
    resolvedTheme.value = 'light'
    const wrapper = mount(GraphCanvas, {
      props: { nodes: [alice, bob], edges: [edge], selectedKey: 'string:alice', layout: 'fcose' },
    })
    const instance = mocks.instances[0]
    const node = { id: () => 'string:alice', data: vi.fn() }
    const edgeElement = { source: () => ({ id: () => 'string:alice' }), data: vi.fn() }
    instance.nodes.mockReturnValue({
      toggleClass: vi.fn(),
      forEach: (callback: (element: any) => void) => callback(node),
    })
    instance.edges.mockReturnValue({
      removeClass: vi.fn(),
      forEach: (callback: (element: any) => void) => callback(edgeElement),
    })
    instance.style.mockClear()
    resolvedTheme.value = 'dark'
    await nextTick()
    expect(node.data).toHaveBeenCalledWith('color', '#e24d8b')
    expect(edgeElement.data).toHaveBeenCalledWith('color', '#e24d8b')
    expect(instance.style).toHaveBeenCalled()
    expect(mocks.created).toHaveLength(1)
    expect(instance.destroy).not.toHaveBeenCalled()
    wrapper.unmount()
    resolvedTheme.value = 'light'
  })

  it('updates cytoscape node labels when reactive node props change without recreating', async () => {
    mocks.created.length = 0
    mocks.instances.length = 0
    mocks.labelUpdates.length = 0
    const nodes = reactive<Vertex[]>([
      {
        ...alice,
        props: { name: [{ type: 'scalar', scalar: { kind: 'string', value: 'Alice' } }] },
      },
    ])
    const wrapper = mount(GraphCanvas, {
      props: { nodes, edges: [], selectedKey: null, layout: 'fcose' },
    })
    const instance = mocks.instances[0]

    nodes[0].props = { name: [{ type: 'scalar', scalar: { kind: 'string', value: 'Alicia' } }] }
    await nextTick()

    expect(mocks.created).toHaveLength(1)
    expect(instance.layout).not.toHaveBeenCalled()
    expect(mocks.labelUpdates).toContainEqual({
      id: 'string:alice',
      field: 'label',
      value: 'Alicia',
    })
    wrapper.unmount()
  })
})
