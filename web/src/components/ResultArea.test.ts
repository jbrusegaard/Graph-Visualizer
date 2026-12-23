import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ResultArea from './ResultArea.vue'
import { useConnectionsStore } from '../stores/connections'
import { useGraphStore } from '../stores/graph'
import { useSchemaStore } from '../stores/schema'
import { useWorkspaceStore } from '../stores/workspace'
import { useQueryStore } from '../stores/query'
import * as client from '../api/client'
import type { Edge, QueryResult, Scalar, Value, Vertex } from '../api/types'

const mocks = vi.hoisted(() => ({ created: [] as any[] }))
const handlers: Record<string, (evt: any) => void> = {}

vi.mock('cytoscape', () => {
  const fn: any = vi.fn((opts: any) => {
    mocks.created.push(opts)
    return {
      on: vi.fn((event: string, selector: string, cb: (evt: any) => void) => {
        handlers[`${event}:${selector}`] = cb
      }),
      destroy: vi.fn(),
      elements: vi.fn(() => ({ unselect: vi.fn() })),
      getElementById: vi.fn(() => ({ select: vi.fn() })),
      nodes: vi.fn(() => ({ addClass: vi.fn(), removeClass: vi.fn(), toggleClass: vi.fn() })),
      edges: vi.fn(() => ({ removeClass: vi.fn() })),
      fit: vi.fn(),
      layout: vi.fn(() => ({ run: vi.fn() })),
      zoom: vi.fn(() => 1),
      center: vi.fn(),
    }
  })
  fn.use = vi.fn()
  return { default: fn }
})

vi.mock('cytoscape-fcose', () => ({ default: {} }))

vi.mock('../api/client', () => ({
  runQuery: vi.fn(),
  fetchElements: vi.fn(),
  fetchSubgraph: vi.fn(),
  fetchElement: vi.fn(),
  updateProperty: vi.fn(),
}))

const s = (kind: Scalar['kind'], value: unknown): Value => ({ type: 'scalar', scalar: { kind, value } })
const alice: Vertex = {
  id: { type: 'string', value: 'alice' },
  label: 'gvperson',
  props: { name: [s('string', 'Alice')] },
}
const bob: Vertex = {
  id: { type: 'string', value: 'bob' },
  label: 'gvperson',
  props: { name: [s('string', 'Bob')] },
}
const k1: Edge = { id: { type: 'string', value: 'k1' }, label: 'gvknows', outV: alice.id, inV: bob.id }
const toValue = (v: Vertex): Value => ({ type: 'vertex', id: v.id, label: v.label, props: v.props })

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  vi.clearAllMocks()
  const connections = useConnectionsStore()
  connections.activeId = 'c1'
  connections.activeProfile = {
    id: 'p1',
    name: 'Local',
    url: 'ws://localhost:8182/gremlin',
    traversalSource: 'g',
  }
  connections.status = 'connected'
  useSchemaStore().schema = {
    vertexLabels: [{ label: 'gvperson', count: 3 }],
    edgeLabels: [],
    vertexPropertyKeys: [],
    edgePropertyKeys: [],
  }
})

describe('ResultArea', () => {
  it('shows landing chips and runs the clicked sample query', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [s('long', '3')], truncated: false })
    const wrapper = mount(ResultArea)
    expect(wrapper.text()).toContain('Write a Gremlin query above, or pick a label on the left.')
    await wrapper.findAll('.landing button').find((b) => b.text() === 'Sample vertices')!.trigger('click')
    await flushPromises()
    expect(useQueryStore().script).toBe('g.V().limit(25)')
    expect(client.runQuery).toHaveBeenCalledWith('c1', {
      script: 'g.V().limit(25)',
      timeoutMs: 30000,
      maxResults: 1000,
    })
    expect(useWorkspaceStore().view).toBe('table')
  })

  it('renders graph by default for graphable results and toggles to table without re-running', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice), toValue(bob)], truncated: false })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const wrapper = mount(ResultArea)
    await wrapper.findAll('.landing button').find((b) => b.text() === 'Sample vertices')!.trigger('click')
    await flushPromises()
    expect(useWorkspaceStore().view).toBe('graph')
    expect(wrapper.find('.graph .legend').text()).toContain('2 nodes')
    await wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Table')!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.result-table tbody tr')).toHaveLength(2)
    expect(client.runQuery).toHaveBeenCalledTimes(1)
  })

  it('falls back to table with a note and disables Graph for non-graphable results', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [s('long', '3')], truncated: false })
    const wrapper = mount(ResultArea)
    await wrapper.findAll('.landing button').find((b) => b.text() === 'Count vertices')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.graph-note').text()).toContain('No vertices or edges in this result')
    expect(wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Graph')!.attributes('disabled')).toBeDefined()
    expect(wrapper.find('.result-table').text()).toContain('3')
  })

  it('shows Raw JSON and the truncated banner', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [s('string', 'hello'), s('string', 'world')], truncated: true })
    const wrapper = mount(ResultArea)
    await wrapper.findAll('.landing button').find((b) => b.text() === 'Count vertices')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.truncated').text()).toContain('Showing first 2 results (maxResults)')
    await wrapper.findAll('button').find((b) => b.text() === 'Raw JSON')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.raw').text()).toContain('"hello"')
    expect(wrapper.find('.graph-note').exists()).toBe(false)
  })

  it('shows Running and hides the toolbar while a query is in flight', async () => {
    let resolve!: (v: QueryResult) => void
    vi.mocked(client.runQuery).mockReturnValue(new Promise((r) => { resolve = r }))
    const wrapper = mount(ResultArea)
    await wrapper.findAll('.landing button').find((b) => b.text() === 'Count vertices')!.trigger('click')
    expect(wrapper.find('.running').text()).toBe('Running…')
    expect(wrapper.find('.result-head').exists()).toBe(false)
    resolve({ results: [s('long', '1')], truncated: false })
    await flushPromises()
    expect(wrapper.find('.result-head').exists()).toBe(true)
  })

  it('renders the browse table with search, pager and detail pane', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice), toValue(bob)], hasMore: true })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    vi.mocked(client.fetchElement).mockResolvedValue({ kind: 'vertex', vertex: { vertex: alice, outEdges: [], inEdges: [] } })
    const wrapper = mount(ResultArea)
    await useWorkspaceStore().runLabel('c1', 'vertex', 'gvperson', 'g')
    await flushPromises()
    expect(useWorkspaceStore().view).toBe('graph')
    await wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Table')!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.element-table tbody tr')).toHaveLength(2)
    expect(wrapper.find('.detail-wrap').exists()).toBe(false)
    await wrapper.get('input[aria-label="Search elements"]').setValue('Ali')
    await wrapper.find('form.search').trigger('submit')
    await flushPromises()
    expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
      kind: 'vertex', label: 'gvperson', offset: 0, limit: 50, search: 'Ali',
    })
    await wrapper.findAll('.element-table tbody tr')[0].trigger('click')
    await flushPromises()
    expect(client.fetchElement).toHaveBeenCalledWith('c1', { kind: 'vertex', id: alice.id })
    expect(wrapper.find('.detail .detail-id').text()).toBe('alice')
    expect(wrapper.find('.detail-wrap').exists()).toBe(true)
    await wrapper.findAll('.pager button').find((b) => b.text() === 'Next')!.trigger('click')
    await flushPromises()
    expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
      kind: 'vertex', label: 'gvperson', offset: 50, limit: 50, search: 'Ali',
    })
  })

  it('saves a property edit from the detail pane and refreshes browse data', async () => {
    const updatedAlice: Vertex = {
      ...alice,
      props: { name: [s('string', 'Alicia')] },
    }
    vi.mocked(client.fetchElements)
      .mockResolvedValueOnce({ elements: [toValue(alice), toValue(bob)], hasMore: true })
      .mockResolvedValueOnce({ elements: [toValue(updatedAlice), toValue(bob)], hasMore: true })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    vi.mocked(client.fetchElement).mockResolvedValue({
      kind: 'vertex',
      vertex: { vertex: alice, outEdges: [], inEdges: [] },
    })
    vi.mocked(client.updateProperty).mockResolvedValue({
      kind: 'vertex',
      vertex: { vertex: updatedAlice, outEdges: [], inEdges: [] },
    })
    const wrapper = mount(ResultArea)
    await useWorkspaceStore().runLabel('c1', 'vertex', 'gvperson', 'g')
    await flushPromises()
    await wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Table')!.trigger('click')
    await flushPromises()
    await wrapper.findAll('.element-table tbody tr')[0].trigger('click')
    await flushPromises()

    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    await wrapper.get('textarea[aria-label="name value"]').setValue('Alicia')
    await wrapper.get('form.prop-editor').trigger('submit')
    await flushPromises()

    expect(client.updateProperty).toHaveBeenCalledWith('c1', {
      kind: 'vertex',
      id: alice.id,
      key: 'name',
      cardinality: 'single',
      values: [{ kind: 'string', value: 'Alicia' }],
    })
    expect(wrapper.find('.detail').text()).toContain('Alicia')
    expect(client.fetchElements).toHaveBeenCalledTimes(2)
    expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
      kind: 'vertex',
      label: 'gvperson',
      offset: 0,
      limit: 50,
      search: undefined,
    })
    expect(wrapper.findAll('.element-table tbody tr')[0].text()).toContain('Alicia')
  })

  it('shows an inline error and keeps the editor open when a property update is rejected', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice)], hasMore: false })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    vi.mocked(client.fetchElement).mockResolvedValue({
      kind: 'vertex',
      vertex: { vertex: alice, outEdges: [], inEdges: [] },
    })
    vi.mocked(client.updateProperty).mockRejectedValue(new Error('invalid property update: nope'))
    const wrapper = mount(ResultArea)
    await useWorkspaceStore().runLabel('c1', 'vertex', 'gvperson', 'g')
    await flushPromises()
    await wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Table')!.trigger('click')
    await flushPromises()
    await wrapper.findAll('.element-table tbody tr')[0].trigger('click')
    await flushPromises()
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    await wrapper.get('textarea[aria-label="name value"]').setValue('Alicia')
    await wrapper.get('form.prop-editor').trigger('submit')
    await flushPromises()

    expect(wrapper.get('.edit-error').text()).toBe('invalid property update: nope')
    expect(wrapper.find('form.prop-editor').exists()).toBe(true)
    expect(client.fetchElements).toHaveBeenCalledTimes(1)
  })

  it('shows a graph warning when subgraph enrichment fails', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice), toValue(bob)], truncated: false })
    vi.mocked(client.fetchSubgraph).mockRejectedValue(new Error('boom'))
    const wrapper = mount(ResultArea)
    await wrapper.findAll('.landing button').find((b) => b.text() === 'Sample vertices')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.warning').text()).toContain('Could not load edges: boom')
  })

  it('shows graph errors such as a failed expand in the warning paragraph', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({
      results: [toValue(alice), toValue(bob)],
      truncated: false,
    })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const wrapper = mount(ResultArea)
    await wrapper
      .findAll('.landing button')
      .find((b) => b.text() === 'Sample vertices')!
      .trigger('click')
    await flushPromises()
    expect(useWorkspaceStore().view).toBe('graph')
    useGraphStore().error = 'neighbors boom'
    await flushPromises()
    expect(wrapper.find('.warning').text()).toContain('neighbors boom')
  })

  it('shows a graph error even when a stale warning is present', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({
      results: [toValue(alice), toValue(bob)],
      truncated: false,
    })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const wrapper = mount(ResultArea)
    await wrapper
      .findAll('.landing button')
      .find((b) => b.text() === 'Sample vertices')!
      .trigger('click')
    await flushPromises()
    useGraphStore().warning = 'Showing at most 500 nodes — 1 more not shown.'
    useGraphStore().error = 'neighbors boom'
    await flushPromises()
    expect(wrapper.find('.warning').text()).toBe('neighbors boom')
  })

  it('shows the empty table state for an empty query result with Graph disabled', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [], truncated: false })
    const wrapper = mount(ResultArea)
    await wrapper.findAll('.landing button').find((b) => b.text() === 'Sample vertices')!.trigger('click')
    await flushPromises()
    expect(useWorkspaceStore().view).toBe('table')
    expect(wrapper.find('.result-table').exists()).toBe(false)
    expect(wrapper.text()).toContain('No results.')
    expect(wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Graph')!.attributes('disabled')).toBeDefined()
  })

  it('shows the empty table state for an empty browse page with Graph disabled', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [], hasMore: false })
    const wrapper = mount(ResultArea)
    await useWorkspaceStore().runLabel('c1', 'vertex', 'gvperson', 'g')
    await flushPromises()
    expect(useWorkspaceStore().view).toBe('table')
    expect(wrapper.find('.graph-note').text()).toContain('No vertices or edges in this result')
    expect(wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Graph')!.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('This label has no elements.')
    expect(wrapper.text()).not.toContain('Loading…')
  })
})
