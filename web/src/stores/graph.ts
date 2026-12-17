import { defineStore } from 'pinia'
import { fetchNeighbors, fetchSubgraph } from '../api/client'
import type { Edge, GremlinID, Subgraph, Value, Vertex } from '../api/types'
import { idKey } from '../id'

export const MAX_GRAPH_NODES = 500

export type GraphLayout = 'fcose' | 'concentric' | 'grid'

export const useGraphStore = defineStore('graph', {
  state: () => ({
    nodes: [] as Vertex[],
    edges: [] as Edge[],
    selectedKey: null as string | null,
    seedKeys: new Set<string>(),
    warning: null as string | null,
    layout: 'fcose' as GraphLayout,
    loading: false,
    error: null as string | null,
  }),
  actions: {
    applySubgraph(sub: Subgraph, seed: boolean) {
      this.nodes = sub.nodes
      this.edges = sub.edges
      this.warning = null
      if (seed) {
        this.seedKeys = new Set(sub.nodes.map((n) => idKey(n.id)))
      }
    },
    async seedFromPage(connId: string, elements: Value[]) {
      const ids: GremlinID[] = []
      for (const el of elements) {
        if (el.type === 'vertex' && el.id) {
          ids.push(el.id)
        }
        if (ids.length >= MAX_GRAPH_NODES) {
          break
        }
      }
      if (!ids.length) {
        this.reset()
        return
      }
      this.loading = true
      this.error = null
      try {
        const sub = await fetchSubgraph(connId, ids)
        this.applySubgraph(sub, true)
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        this.loading = false
      }
    },
    async seedFromEdge(connId: string, edge: Edge) {
      this.loading = true
      this.error = null
      try {
        const sub = await fetchSubgraph(connId, [edge.outV, edge.inV])
        this.applySubgraph(sub, true)
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        this.loading = false
      }
    },
    async expand(connId: string, vertex: Vertex) {
      this.loading = true
      this.error = null
      try {
        const sub = await fetchNeighbors(connId, { id: vertex.id, direction: 'both' })
        const kept = new Set(this.nodes.map((n) => idKey(n.id)))
        const edgeKeys = new Set(this.edges.map((e) => idKey(e.id)))
        const newNodes: Vertex[] = []
        let clipped = 0
        for (const n of sub.nodes) {
          const key = idKey(n.id)
          if (kept.has(key)) {
            continue
          }
          if (kept.size >= MAX_GRAPH_NODES) {
            clipped++
            continue
          }
          kept.add(key)
          newNodes.push(n)
        }
        const newEdges: Edge[] = []
        for (const e of sub.edges) {
          if (!kept.has(idKey(e.outV)) || !kept.has(idKey(e.inV))) {
            continue
          }
          const key = idKey(e.id)
          if (edgeKeys.has(key)) {
            continue
          }
          edgeKeys.add(key)
          newEdges.push(e)
        }
        this.nodes = [...this.nodes, ...newNodes]
        this.edges = [...this.edges, ...newEdges]
        this.warning =
          clipped > 0 ? `Showing at most ${MAX_GRAPH_NODES} nodes — ${clipped} more not shown.` : null
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        this.loading = false
      }
    },
    collapse(vertex: Vertex) {
      const vKey = idKey(vertex.id)
      const remove = new Set<string>()
      for (const e of this.edges) {
        const out = idKey(e.outV)
        const inn = idKey(e.inV)
        if (out === vKey && !this.seedKeys.has(inn)) {
          remove.add(inn)
        }
        if (inn === vKey && !this.seedKeys.has(out)) {
          remove.add(out)
        }
      }
      if (!remove.size) {
        return
      }
      this.nodes = this.nodes.filter((n) => !remove.has(idKey(n.id)))
      this.edges = this.edges.filter(
        (e) => !remove.has(idKey(e.outV)) && !remove.has(idKey(e.inV)),
      )
    },
    select(key: string | null) {
      this.selectedKey = key
    },
    reset() {
      this.nodes = []
      this.edges = []
      this.selectedKey = null
      this.seedKeys = new Set()
      this.warning = null
      this.error = null
      this.loading = false
    },
  },
})
