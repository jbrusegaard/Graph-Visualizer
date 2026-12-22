import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkspaceStore } from './workspace'
import { useQueryStore } from './query'
import { useBrowseStore } from './browse'
import { useGraphStore } from './graph'
import * as client from '../api/client'
import type { Edge, ElementDetail, QueryResult, Scalar, Value, Vertex } from '../api/types'

vi.mock('../api/client', () => ({
  runQuery: vi.fn(),
  fetchElements: vi.fn(),
  fetchSubgraph: vi.fn(),
  fetchElement: vi.fn(),
}))

const s = (kind: Scalar['kind'], value: unknown): Value => ({ type: 'scalar', scalar: { kind, value } })
const alice: Vertex = { id: { type: 'string', value: 'alice' }, label: 'gvperson', props: {} }
const bob: Vertex = { id: { type: 'string', value: 'bob' }, label: 'gvperson', props: {} }
const k1: Edge = { id: { type: 'string', value: 'k1' }, label: 'gvknows', outV: alice.id, inV: bob.id }
const toValue = (v: Vertex): Value => ({ type: 'vertex', id: v.id, label: v.label, props: v.props })

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
})

describe('workspace store', () => {
  it('graphable query result defaults to graph and seeds the graph', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice), toValue(bob)], truncated: false })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    await ws.runQuery('c1')
    expect(client.runQuery).toHaveBeenCalledWith('c1', { script: 'g.V()', timeoutMs: 30000, maxResults: 1000 })
    expect(ws.source).toBe('query')
    expect(ws.view).toBe('graph')
    expect(ws.graphable).toBe(true)
    expect(ws.graphBuilt).toBe(true)
    expect(useGraphStore().nodes).toHaveLength(2)
    expect(query.history).toEqual(['g.V()'])
  })

  it('scalar result falls back to table and does not fetch a graph', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [s('long', '3')], truncated: false })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V().count()'
    await ws.runQuery('c1')
    expect(ws.view).toBe('table')
    expect(ws.graphable).toBe(false)
    expect(ws.graphBuilt).toBe(false)
    expect(client.fetchSubgraph).not.toHaveBeenCalled()
  })

  it('table preference sticks and graph builds lazily once per result', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice)], truncated: false })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V()'
    await ws.runQuery('c1')
    await ws.setView('table', 'c1')
    expect(ws.preferredView).toBe('table')
    vi.mocked(client.fetchSubgraph).mockClear()
    await ws.runQuery('c1')
    expect(ws.view).toBe('table')
    expect(client.fetchSubgraph).not.toHaveBeenCalled()
    await ws.setView('graph', 'c1')
    expect(ws.view).toBe('graph')
    expect(client.fetchSubgraph).toHaveBeenCalledTimes(1)
    await ws.setView('table', 'c1')
    await ws.setView('graph', 'c1')
    expect(client.fetchSubgraph).toHaveBeenCalledTimes(1)
  })

  it('graph preference falls back for a scalar result and returns for the next graphable one', async () => {
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V()'
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [toValue(alice)], truncated: false })
    await ws.runQuery('c1')
    await ws.setView('graph', 'c1')
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [s('long', '3')], truncated: false })
    await ws.runQuery('c1')
    expect(ws.view).toBe('table')
    expect(ws.graphable).toBe(false)
    expect(ws.preferredView).toBe('graph')
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [toValue(alice)], truncated: false })
    await ws.runQuery('c1')
    expect(ws.view).toBe('graph')
    expect(ws.preferredView).toBe('graph')
  })

  it('Raw leaves preferredView unchanged and Graph is ignored while non-graphable', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [s('long', '3')], truncated: false })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V().count()'
    await ws.runQuery('c1')
    await ws.setView('raw', 'c1')
    expect(ws.view).toBe('raw')
    expect(ws.preferredView).toBeNull()
    await ws.setView('graph', 'c1')
    expect(ws.view).toBe('raw')
    await ws.setView('table', 'c1')
    expect(ws.preferredView).toBe('table')
    await ws.setView('raw', 'c1')
    expect(ws.preferredView).toBe('table')
  })

  it('failed query resets source to landing, sets error and keeps preferredView', async () => {
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [toValue(alice)], truncated: false })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    await ws.runQuery('c1')
    await ws.setView('table', 'c1')
    vi.mocked(client.runQuery).mockRejectedValueOnce(new Error('syntax error'))
    await ws.runQuery('c1')
    expect(ws.source).toBeNull()
    expect(query.error).toBe('syntax error')
    expect(query.result).toBeNull()
    expect(ws.preferredView).toBe('table')
    expect(useGraphStore().nodes).toEqual([])
  })

  it('running clears the previous result immediately and blocks concurrent runs', async () => {
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [toValue(alice)], truncated: false })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    await ws.runQuery('c1')
    let resolve!: (v: QueryResult) => void
    vi.mocked(client.runQuery).mockReturnValueOnce(new Promise((r) => { resolve = r }))
    const pending = ws.runQuery('c1')
    expect(query.running).toBe(true)
    expect(query.result).toBeNull()
    expect(ws.source).toBe('query')
    expect(useGraphStore().nodes).toEqual([])
    void ws.runQuery('c1')
    expect(client.runQuery).toHaveBeenCalledTimes(2)
    resolve({ results: [s('long', '1')], truncated: false })
    await pending
    expect(query.running).toBe(false)
    expect(ws.view).toBe('table')
  })

  it('stale query response is ignored after a label click', async () => {
    let resolveQuery!: (v: QueryResult) => void
    vi.mocked(client.runQuery).mockReturnValueOnce(new Promise((r) => { resolveQuery = r }))
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice), toValue(bob)], hasMore: false })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    const pending = ws.runQuery('c1')
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g2')
    resolveQuery({ results: [s('long', '99')], truncated: false })
    await pending
    expect(ws.source).toBe('browse')
    expect(ws.view).toBe('graph')
    expect(query.result).toBeNull()
    expect(query.error).toBeNull()
    expect(query.script).toBe("g2.V().hasLabel('gvperson')")
    expect(useGraphStore().nodes).toHaveLength(2)
    expect(query.running).toBe(false)
  })

  it('a label click during a running query clears running so Run is usable immediately', async () => {
    let resolveQuery!: (v: QueryResult) => void
    vi.mocked(client.runQuery).mockReturnValueOnce(new Promise((r) => { resolveQuery = r }))
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice)], hasMore: false })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    const pending = ws.runQuery('c1')
    expect(query.running).toBe(true)
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g')
    expect(query.running).toBe(false)
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [s('long', '1')], truncated: false })
    query.script = 'g.V().count()'
    const next = ws.runQuery('c1')
    expect(query.running).toBe(true)
    resolveQuery({ results: [toValue(bob)], truncated: false })
    await pending
    await next
    expect(query.running).toBe(false)
    expect(ws.source).toBe('query')
  })

  it('a stale query settling does not clear the newer query running flag', async () => {
    let resolveA!: (v: QueryResult) => void
    let resolveB!: (v: QueryResult) => void
    vi.mocked(client.runQuery)
      .mockReturnValueOnce(new Promise((r) => { resolveA = r }))
      .mockReturnValueOnce(new Promise((r) => { resolveB = r }))
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice)], hasMore: false })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    const pendingA = ws.runQuery('c1')
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g')
    expect(query.running).toBe(false)
    query.script = 'g.V().limit(1)'
    const pendingB = ws.runQuery('c1')
    expect(query.running).toBe(true)
    resolveA({ results: [s('long', '99')], truncated: false })
    await pendingA
    expect(query.running).toBe(true)
    resolveB({ results: [s('long', '1')], truncated: false })
    await pendingB
    expect(query.running).toBe(false)
    expect(ws.source).toBe('query')
  })

  it('label click loads the browse page and seeds the graph from page elements', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice), toValue(bob)], hasMore: false })
    const ws = useWorkspaceStore()
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g')
    expect(client.fetchElements).toHaveBeenCalledWith('c1', {
      kind: 'vertex', label: 'gvperson', offset: 0, limit: 50, search: undefined,
    })
    expect(ws.source).toBe('browse')
    expect(ws.view).toBe('graph')
    expect(ws.graphable).toBe(true)
    expect(useGraphStore().nodes).toHaveLength(2)
    expect(useQueryStore().script).toBe("g.V().hasLabel('gvperson')")
  })

  it('browse page changes keep the current view, update graphability and re-seed in graph view', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice)], hasMore: false })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const ws = useWorkspaceStore()
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g')
    expect(ws.view).toBe('graph')
    useBrowseStore().elements = []
    await ws.browsePageChanged('c1')
    expect(ws.graphable).toBe(false)
    expect(ws.view).toBe('table')
    expect(ws.preferredView).toBeNull()
    useBrowseStore().elements = [toValue(alice), toValue(bob)]
    await ws.browsePageChanged('c1')
    expect(ws.graphable).toBe(true)
    expect(ws.view).toBe('table')
    expect(useGraphStore().nodes).toEqual([])
  })

  it('reset clears result, selection, graph and view preference', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice)], truncated: false })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V()'
    await ws.runQuery('c1')
    await ws.setView('table', 'c1')
    useBrowseStore().selected = { kind: 'vertex', id: alice.id }
    useBrowseStore().elements = [toValue(alice)]
    ws.reset()
    expect(ws.source).toBeNull()
    expect(ws.view).toBe('graph')
    expect(ws.preferredView).toBeNull()
    expect(ws.graphable).toBe(false)
    expect(useQueryStore().result).toBeNull()
    expect(useGraphStore().nodes).toEqual([])
    expect(useBrowseStore().selected).toBeNull()
    expect(useBrowseStore().elements).toEqual([])
  })

  it('propertyUpdated patches query results and graph without re-running the query', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({
      results: [toValue(alice), toValue(bob)],
      truncated: false,
    })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V()'
    await ws.runQuery('c1')
    expect(client.runQuery).toHaveBeenCalledTimes(1)
    expect(client.fetchSubgraph).toHaveBeenCalledTimes(1)
    const updatedAlice: Vertex = { ...alice, props: { name: [s('string', 'Alicia')] } }
    const updatedBob: Vertex = { ...bob, props: { name: [s('string', 'Robert')] } }
    const updatedEdge: Edge = { ...k1, props: { weight: [s('double', 2.5)] } }
    const detail: ElementDetail = {
      kind: 'vertex',
      vertex: {
        vertex: updatedAlice,
        outEdges: [{ edge: updatedEdge, other: updatedBob, dir: 'out' }],
        inEdges: [],
      },
    }

    await ws.propertyUpdated('c1', detail)

    expect(client.runQuery).toHaveBeenCalledTimes(1)
    expect(client.fetchSubgraph).toHaveBeenCalledTimes(1)
    expect(useQueryStore().result?.results[0].props?.name[0].scalar?.value).toBe('Alicia')
    expect(useGraphStore().nodes[0].props.name[0].scalar?.value).toBe('Alicia')
    expect(useGraphStore().nodes[1].props.name[0].scalar?.value).toBe('Robert')
    expect(useGraphStore().edges[0].props?.weight[0].scalar?.value).toBe(2.5)
  })

  it('propertyUpdated reloads the current browse page and patches graph without reseeding', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({
      elements: [toValue(alice), toValue(bob)],
      hasMore: false,
    })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const ws = useWorkspaceStore()
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g')
    const browse = useBrowseStore()
    browse.offset = 50
    browse.search = 'Ali'
    vi.mocked(client.fetchElements).mockClear()
    vi.mocked(client.fetchElements).mockResolvedValue({
      elements: [{ ...toValue(alice), props: { name: [s('string', 'Alicia')] } }],
      hasMore: false,
    })
    vi.mocked(client.fetchSubgraph).mockClear()
    const updatedAlice: Vertex = { ...alice, props: { name: [s('string', 'Alicia')] } }
    const detail: ElementDetail = {
      kind: 'vertex',
      vertex: { vertex: updatedAlice, outEdges: [], inEdges: [] },
    }

    await ws.propertyUpdated('c1', detail)

    expect(client.fetchElements).toHaveBeenCalledWith('c1', {
      kind: 'vertex',
      label: 'gvperson',
      offset: 50,
      limit: 50,
      search: 'Ali',
    })
    expect(client.fetchSubgraph).not.toHaveBeenCalled()
    expect(browse.elements[0].props?.name[0].scalar?.value).toBe('Alicia')
    expect(useGraphStore().nodes[0].props.name[0].scalar?.value).toBe('Alicia')
  })

  it('propertyUpdated keeps browse view mounted while refreshing data', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({
      elements: [toValue(alice), toValue(bob)],
      hasMore: false,
    })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const ws = useWorkspaceStore()
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g')
    const browse = useBrowseStore()
    let resolve!: (result: { elements: Value[]; hasMore: boolean }) => void
    vi.mocked(client.fetchElements).mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )
    const updatedAlice: Vertex = { ...alice, props: { name: [s('string', 'Alicia')] } }
    const detail: ElementDetail = {
      kind: 'vertex',
      vertex: { vertex: updatedAlice, outEdges: [], inEdges: [] },
    }

    const pending = ws.propertyUpdated('c1', detail)

    expect(browse.loading).toBe(false)
    resolve({ elements: [{ ...toValue(alice), props: updatedAlice.props }], hasMore: false })
    await pending
    expect(browse.loading).toBe(false)
  })
})
