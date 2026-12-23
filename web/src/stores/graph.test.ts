import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { MAX_GRAPH_NODES, useGraphStore } from './graph'
import * as client from '../api/client'
import type { Edge, ElementDetail, Scalar, Subgraph, Value, Vertex } from '../api/types'

vi.mock('../api/client', () => ({
  fetchSubgraph: vi.fn(),
  fetchNeighbors: vi.fn(),
}))

function mkVertex(n: number): Vertex {
  return {
    id: { type: 'string', value: `v${n}` },
    label: 'gvperson',
    props: { name: [{ type: 'scalar', scalar: { kind: 'string', value: `P${n}` } }] },
  }
}

const s = (kind: Scalar['kind'], value: unknown): Value => ({
  type: 'scalar',
  scalar: { kind, value },
})

function mkEdge(out: string, inn: string, id: string): Edge {
  return {
    id: { type: 'string', value: id },
    label: 'gvknows',
    outV: { type: 'string', value: out },
    inV: { type: 'string', value: inn },
  }
}

function toValue(v: Vertex): Value {
  return { type: 'vertex', id: v.id, label: v.label, props: v.props }
}

function toEdge(e: Edge): Value {
  return { type: 'edge', id: e.id, label: e.label, outV: e.outV, inV: e.inV, props: e.props }
}

const alice = mkVertex(0)
const bob = mkVertex(1)
const k1 = mkEdge('v0', 'v1', 'k1')

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

describe('graph store', () => {
  it('vertices-only: fetches the subgraph for returned vertices', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toValue(bob)])
    expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [alice.id, bob.id])
    expect(store.nodes).toEqual([alice, bob])
    expect(store.edges).toEqual([k1])
    expect(store.seedKeys.has('string:v0')).toBe(true)
    expect(store.warning).toBeNull()
  })

  it('vertices-only: falls back to extracted vertices when the subgraph is empty', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [], edges: [] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toValue(bob)])
    expect(store.nodes).toEqual([alice, bob])
    expect(store.edges).toEqual([])
    expect(store.seedKeys.has('string:v1')).toBe(true)
  })

  it('edge-only: fetches endpoint vertices but keeps only the queried edges', async () => {
    const reverse = mkEdge('v1', 'v0', 'k2')
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1, reverse] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toEdge(k1)])
    expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [alice.id, bob.id])
    expect(store.edges.map((e) => e.id.value)).toEqual(['k1'])
    expect(store.nodes.map((n) => n.id.value)).toEqual(['v0', 'v1'])
  })

  it('complete vertex+edge results skip the subgraph call', async () => {
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toValue(bob), toEdge(k1)])
    expect(client.fetchSubgraph).not.toHaveBeenCalled()
    expect(store.edges).toHaveLength(1)
    expect(store.seedKeys.has('string:v0')).toBe(true)
    expect(store.seedKeys.has('string:v1')).toBe(true)
  })

  it('missing endpoints are fetched and unreturned endpoints become placeholders', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toEdge(k1)])
    expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [alice.id, bob.id])
    expect(store.nodes.map((n) => n.id.value)).toEqual(['v0', 'v1'])
    expect(store.nodes[1].label).toBe('')
  })

  it('subgraph failure keeps the extracted graph, adds placeholders and warns', async () => {
    vi.mocked(client.fetchSubgraph).mockRejectedValue(new Error('boom'))
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toEdge(k1)])
    expect(store.nodes.map((n) => n.id.value)).toEqual(['v0', 'v1'])
    expect(store.edges).toHaveLength(1)
    expect(store.warning).toBe('Could not load edges: boom')
    expect(store.loading).toBe(false)
  })

  it('ignores a stale seed response after reset', async () => {
    let resolve!: (v: Subgraph) => void
    vi.mocked(client.fetchSubgraph).mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )
    const store = useGraphStore()
    const pending = store.seedFromResults('c1', [toValue(alice)])
    store.reset()
    resolve({ nodes: [alice], edges: [] })
    await pending
    expect(store.nodes).toEqual([])
    expect(store.loading).toBe(false)
  })

  it('ignores a stale seed response after a newer seed starts', async () => {
    let resolveFirst!: (v: Subgraph) => void
    vi.mocked(client.fetchSubgraph)
      .mockReturnValueOnce(
        new Promise((r) => {
          resolveFirst = r
        }),
      )
      .mockResolvedValueOnce({ nodes: [bob], edges: [] })
    const store = useGraphStore()
    const first = store.seedFromResults('c1', [toValue(alice)])
    await store.seedFromResults('c1', [toValue(bob)])
    resolveFirst({ nodes: [alice], edges: [] })
    await first
    expect(store.nodes.map((n) => n.id.value)).toEqual(['v1'])
    expect(store.loading).toBe(false)
  })

  it('preserves typed ids for fetched endpoints and placeholders', async () => {
    const out: Vertex = { id: { type: 'long', value: '1' }, label: 'gvperson', props: {} }
    const edge: Edge = {
      id: { type: 'uuid', value: 'e1' },
      label: 'gvknows',
      outV: { type: 'long', value: '1' },
      inV: { type: 'long', value: '2' },
    }
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [out], edges: [] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(out), toEdge(edge)])
    expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [
      { type: 'long', value: '1' },
      { type: 'long', value: '2' },
    ])
    expect(store.nodes[1]).toEqual({ id: { type: 'long', value: '2' }, label: '', props: {} })
    expect(store.seedKeys.has('long:1')).toBe(true)
    expect(store.seedKeys.has('long:2')).toBe(true)
  })

  it('caps the subgraph ids at 500 and keeps the clipped warning path', async () => {
    const many = Array.from({ length: 502 }, (_, i) => mkVertex(i))
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: many.slice(0, 500), edges: [] })
    const store = useGraphStore()
    await store.seedFromResults('c1', many.map(toValue))
    expect(vi.mocked(client.fetchSubgraph).mock.calls[0][1]).toHaveLength(500)
    expect(store.nodes).toHaveLength(502)
    expect(store.nodes[0].id.value).toBe('v0')
    expect(store.nodes[501].id.value).toBe('v501')
  })

  it('non-graphable results clear the graph without fetching', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice)])
    vi.mocked(client.fetchSubgraph).mockClear()
    await store.seedFromResults('c1', [
      { type: 'scalar', scalar: { kind: 'string', value: 'x' } },
    ])
    expect(client.fetchSubgraph).not.toHaveBeenCalled()
    expect(store.nodes).toEqual([])
    expect(store.edges).toEqual([])
    expect(store.seedKeys.size).toBe(0)
    expect(store.warning).toBeNull()
    expect(store.loading).toBe(false)
  })

  it('expand merges deduped nodes and edges', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice)])
    vi.mocked(client.fetchNeighbors).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    await store.expand('c1', alice)
    expect(client.fetchNeighbors).toHaveBeenCalledWith('c1', { id: alice.id, direction: 'both' })
    expect(store.nodes).toHaveLength(2)
    expect(store.edges).toHaveLength(1)
    await store.expand('c1', alice)
    expect(store.nodes).toHaveLength(2)
    expect(store.edges).toHaveLength(1)
    expect(store.warning).toBeNull()
  })

  it('expand clips new nodes at the node cap and warns', async () => {
    const seedNodes = Array.from({ length: MAX_GRAPH_NODES - 1 }, (_, i) => mkVertex(i))
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: seedNodes, edges: [] })
    const store = useGraphStore()
    await store.seedFromResults('c1', seedNodes.map(toValue))
    expect(store.nodes).toHaveLength(MAX_GRAPH_NODES - 1)

    const extra = [mkVertex(1000), mkVertex(1001), mkVertex(1002)]
    vi.mocked(client.fetchNeighbors).mockResolvedValue({
      nodes: [seedNodes[0], ...extra],
      edges: [mkEdge('v0', 'v1000', 'e1'), mkEdge('v0', 'v1001', 'e2')],
    })
    await store.expand('c1', seedNodes[0])
    expect(store.nodes).toHaveLength(MAX_GRAPH_NODES)
    expect(store.warning).not.toBeNull()
    expect(store.edges).toHaveLength(1)
    expect(store.edges[0].id.value).toBe('e1')
  })

  it('collapse removes only non-seed neighbors of the vertex', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toValue(bob)])
    const carol = mkVertex(99)
    vi.mocked(client.fetchNeighbors).mockResolvedValue({
      nodes: [alice, carol],
      edges: [mkEdge('v0', 'v99', 'e2')],
    })
    await store.expand('c1', alice)
    expect(store.nodes).toHaveLength(3)
    store.collapse(alice)
    expect(store.nodes.map((n) => n.id.value).sort()).toEqual(['v0', 'v1'])
    expect(store.edges.map((e) => e.id.value)).toEqual(['k1'])
  })

  it('select and reset manage selection and clear the graph', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toValue(bob)])
    store.select('string:v0')
    expect(store.selectedKey).toBe('string:v0')
    store.reset()
    expect(store.nodes).toEqual([])
    expect(store.edges).toEqual([])
    expect(store.selectedKey).toBeNull()
    expect(store.seedKeys.size).toBe(0)
    expect(store.warning).toBeNull()
  })

  it('records errors from fetchNeighbors', async () => {
    vi.mocked(client.fetchNeighbors).mockRejectedValue(new Error('neighbors boom'))
    const store = useGraphStore()
    await store.expand('c1', alice)
    expect(store.error).toBe('neighbors boom')
    expect(store.loading).toBe(false)
  })

  it('ignores a stale expand response after reset', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    let resolve!: (v: Subgraph) => void
    vi.mocked(client.fetchNeighbors).mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice)])
    const pending = store.expand('c1', alice)
    store.reset()
    resolve({ nodes: [bob], edges: [k1] })
    await pending
    expect(store.nodes).toEqual([])
    expect(store.edges).toEqual([])
    expect(store.error).toBeNull()
    expect(store.loading).toBe(false)
  })

  it('ignores a stale expand error after reset', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    let reject!: (err: Error) => void
    vi.mocked(client.fetchNeighbors).mockReturnValue(
      new Promise((_, r) => {
        reject = r
      }),
    )
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice)])
    const pending = store.expand('c1', alice)
    store.reset()
    reject(new Error('neighbors boom'))
    await pending
    expect(store.error).toBeNull()
    expect(store.loading).toBe(false)
  })

  it('applyDetail mutates an existing vertex, incident edge, and neighbor in place', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toValue(bob)])
    const nodesRef = store.nodes
    const edgesRef = store.edges
    const aliceObj = store.nodes[0]
    const bobObj = store.nodes[1]
    const edgeObj = store.edges[0]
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

    store.applyDetail(detail)

    expect(store.nodes).toBe(nodesRef)
    expect(store.edges).toBe(edgesRef)
    expect(store.nodes[0]).toBe(aliceObj)
    expect(store.nodes[1]).toBe(bobObj)
    expect(store.edges[0]).toBe(edgeObj)
    expect(store.nodes[0].props.name[0].scalar?.value).toBe('Alicia')
    expect(store.nodes[1].props.name[0].scalar?.value).toBe('Robert')
    expect(store.edges[0].props?.weight[0].scalar?.value).toBe(2.5)
  })

  it('applyDetail mutates an existing edge and its endpoint nodes in place', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toValue(bob)])
    const nodesRef = store.nodes
    const edgesRef = store.edges
    const updatedAlice: Vertex = { ...alice, props: { name: [s('string', 'Alicia')] } }
    const updatedBob: Vertex = { ...bob, props: { name: [s('string', 'Robert')] } }
    const updatedEdge: Edge = { ...k1, props: { weight: [s('double', 3.5)] } }
    const detail: ElementDetail = {
      kind: 'edge',
      edge: { edge: updatedEdge, outV: updatedAlice, inV: updatedBob },
    }

    store.applyDetail(detail)

    expect(store.nodes).toBe(nodesRef)
    expect(store.edges).toBe(edgesRef)
    expect(store.edges[0].props?.weight[0].scalar?.value).toBe(3.5)
    expect(store.nodes[0].props.name[0].scalar?.value).toBe('Alicia')
    expect(store.nodes[1].props.name[0].scalar?.value).toBe('Robert')
  })

  it('applyDetail ignores unknown element ids without replacing graph arrays', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const store = useGraphStore()
    await store.seedFromResults('c1', [toValue(alice), toValue(bob)])
    const nodesRef = store.nodes
    const edgesRef = store.edges
    const before = JSON.stringify({ nodes: store.nodes, edges: store.edges })
    const other: Vertex = { id: { type: 'string', value: 'other' }, label: 'gvperson', props: {} }
    store.applyDetail({
      kind: 'vertex',
      vertex: { vertex: other, outEdges: [], inEdges: [] },
    })
    expect(store.nodes).toBe(nodesRef)
    expect(store.edges).toBe(edgesRef)
    expect(JSON.stringify({ nodes: store.nodes, edges: store.edges })).toBe(before)
  })
})
