import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { MAX_GRAPH_NODES, useGraphStore } from './graph'
import * as client from '../api/client'
import type { Edge, Value, Vertex } from '../api/types'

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

const alice = mkVertex(0)
const bob = mkVertex(1)
const k1 = mkEdge('v0', 'v1', 'k1')

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

describe('graph store', () => {
  it('seedFromPage fetches the subgraph for page vertices only', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const store = useGraphStore()
    await store.seedFromPage('c1', [toValue(alice), toValue(bob), { type: 'scalar', scalar: { kind: 'string', value: 'x' } }])
    expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [alice.id, bob.id])
    expect(store.nodes).toEqual([alice, bob])
    expect(store.edges).toEqual([k1])
    expect(store.seedKeys.has('string:v0')).toBe(true)
    expect(store.seedKeys.has('string:v1')).toBe(true)
  })

  it('seedFromEdge seeds the two endpoints', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
    const store = useGraphStore()
    await store.seedFromEdge('c1', k1)
    expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [k1.outV, k1.inV])
    expect(store.nodes).toHaveLength(2)
    expect(store.edges).toHaveLength(1)
  })

  it('expand merges deduped nodes and edges', async () => {
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const store = useGraphStore()
    await store.seedFromPage('c1', [toValue(alice)])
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
    await store.seedFromPage('c1', seedNodes.map(toValue))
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
    await store.seedFromPage('c1', [toValue(alice), toValue(bob)])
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
    await store.seedFromPage('c1', [toValue(alice), toValue(bob)])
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
})
