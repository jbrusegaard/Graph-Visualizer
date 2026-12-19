import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import Workspace from './Workspace.vue'
import ThemeToggle from './ThemeToggle.vue'
import { useConnectionsStore } from '../stores/connections'
import { useQueryStore } from '../stores/query'
import { useSchemaStore } from '../stores/schema'
import { useWorkspaceStore } from '../stores/workspace'
import * as client from '../api/client'

vi.mock('@codemirror/view', () => ({
  EditorView: class {
    static updateListener = { of: () => ({}) }
    static theme = () => ({})
    destroy() {}
    dispatch() {}
    focus() {}
    state = { doc: { toString: () => '' } }
  },
  keymap: { of: () => ({}) },
}))
vi.mock('@codemirror/state', () => ({ EditorState: { create: () => ({}) } }))
vi.mock('@codemirror/commands', () => ({ defaultKeymap: [] }))
vi.mock('@codemirror/language', () => ({ StreamLanguage: { define: () => ({}) } }))
vi.mock('@codemirror/legacy-modes/mode/groovy', () => ({ groovy: {} }))
vi.mock('../gremlin/completion', () => ({ gremlinAutocompletion: () => ({}) }))
vi.mock('../gremlin/hint', () => ({ gremlinHint: () => ({}) }))

vi.mock('cytoscape', () => {
  const fn: any = vi.fn(() => ({
    on: vi.fn(),
    destroy: vi.fn(),
    elements: vi.fn(() => ({ unselect: vi.fn() })),
    getElementById: vi.fn(() => ({ select: vi.fn() })),
    nodes: vi.fn(() => ({ addClass: vi.fn(), removeClass: vi.fn(), toggleClass: vi.fn() })),
    edges: vi.fn(() => ({ removeClass: vi.fn() })),
    fit: vi.fn(),
    layout: vi.fn(() => ({ run: vi.fn() })),
    zoom: vi.fn(() => 1),
    center: vi.fn(),
  }))
  fn.use = vi.fn()
  return { default: fn }
})
vi.mock('cytoscape-fcose', () => ({ default: {} }))

vi.mock('../api/client', () => ({
  runQuery: vi.fn(),
  fetchElements: vi.fn(),
  fetchSubgraph: vi.fn(),
  fetchElement: vi.fn(),
}))

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  vi.clearAllMocks()
})

describe('Workspace', () => {
  it('keeps the query editor mounted while the result view is Table', async () => {
    const connections = useConnectionsStore()
    connections.activeId = 'c1'
    connections.activeProfile = {
      id: 'p1',
      name: 'Local',
      url: 'ws://localhost:8182/gremlin',
      traversalSource: 'g',
    }
    connections.status = 'connected'
    const query = useQueryStore()
    query.script = 'g.V()'
    query.result = {
      results: [
        { type: 'vertex', id: { type: 'string', value: 'alice' }, label: 'gvperson', props: {} },
      ],
      truncated: false,
    }
    const ws = useWorkspaceStore()
    ws.source = 'query'
    ws.graphable = true
    ws.view = 'table'
    ws.preferredView = 'table'
    const wrapper = mount(Workspace)
    expect(wrapper.find('.editor-host').exists()).toBe(true)
    expect(wrapper.find('.tabs').exists()).toBe(false)
    expect(wrapper.findAll('.result-table tbody tr')).toHaveLength(1)
    expect(wrapper.find('.notice').text()).toContain('mutations apply immediately')
  })

  it('includes the shared theme toggle in the connected top bar', () => {
    const connections = useConnectionsStore()
    connections.activeId = 'c1'
    connections.activeProfile = {
      id: 'p1',
      name: 'Local',
      url: 'ws://localhost:8182/gremlin',
      traversalSource: 'g',
    }
    connections.status = 'connected'

    const wrapper = mount(Workspace)

    expect(wrapper.findComponent(ThemeToggle).exists()).toBe(true)
  })

  it('clicking a sidebar label runs its query and shows the browse table', async () => {
    const connections = useConnectionsStore()
    connections.activeId = 'c1'
    connections.activeProfile = {
      id: 'p1',
      name: 'Local',
      url: 'ws://localhost:8182/gremlin',
      traversalSource: 'g2',
    }
    connections.status = 'connected'
    useSchemaStore().schema = {
      vertexLabels: [{ label: 'gvperson', count: 3 }],
      edgeLabels: [],
      vertexPropertyKeys: [],
      edgePropertyKeys: [],
    }
    vi.mocked(client.fetchElements).mockResolvedValue({
      elements: [
        { type: 'vertex', id: { type: 'string', value: 'alice' }, label: 'gvperson', props: {} },
      ],
      hasMore: false,
    })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({
      nodes: [{ id: { type: 'string', value: 'alice' }, label: 'gvperson', props: {} }],
      edges: [],
    })
    const wrapper = mount(Workspace)
    await wrapper
      .findAll('.sidebar .label-row')
      .find((b) => b.text().includes('gvperson'))!
      .trigger('click')
    await flushPromises()
    expect(client.fetchElements).toHaveBeenCalledWith('c1', {
      kind: 'vertex',
      label: 'gvperson',
      offset: 0,
      limit: 50,
      search: undefined,
    })
    expect(useQueryStore().script).toBe("g2.V().hasLabel('gvperson')")
    expect(useWorkspaceStore().source).toBe('browse')
    await wrapper
      .findAll('.view-toggle button')
      .find((b) => b.text() === 'Table')!
      .trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.element-table tbody tr')).toHaveLength(1)
    expect(wrapper.find('.editor-host').exists()).toBe(true)
  })
})
