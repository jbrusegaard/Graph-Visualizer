import { defineStore } from 'pinia'
import { fetchNeighbors, fetchSubgraph } from '../api/client'
import type { Edge, ElementDetail, GremlinID, Value, Vertex } from '../api/types'
import { extractGraph } from '../graphExtract'
import { idKey } from '../id'
import type { GraphLayout } from '../graphModel'

export type { GraphLayout } from '../graphModel'

export const MAX_GRAPH_NODES = 500

// Extracted vertices keep their order; fetched subgraph nodes win on key
// collisions; endpoints of edges that still have no node become placeholders
// so every edge has something to render.
function withEndpointPlaceholders(
  vertices: Vertex[],
  fetched: Vertex[],
  edges: Edge[],
): Vertex[] {
  const nodes = new Map<string, Vertex>()
  for (const vertex of vertices) {
    nodes.set(idKey(vertex.id), vertex)
  }
  for (const vertex of fetched) {
    nodes.set(idKey(vertex.id), vertex)
  }
  for (const edge of edges) {
    for (const id of [edge.outV, edge.inV]) {
      const key = idKey(id)
      if (!nodes.has(key)) {
        nodes.set(key, { id, label: '', props: {} })
      }
    }
  }
  return [...nodes.values()]
}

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
    seedSeq: 0,
  }),
  actions: {
    async seedFromResults(connId: string, values: Value[]) {
      const seq = ++this.seedSeq
      const extracted = extractGraph(values)
      this.nodes = []
      this.edges = []
      this.selectedKey = null
      this.seedKeys = new Set()
      this.warning = null
      this.error = null
      if (!extracted.graphable) {
        this.loading = false
        return
      }

      const vertexKeys = new Set(extracted.vertices.map((v) => idKey(v.id)))
      const missingKeys = new Set<string>()
      const missingEndpoints: GremlinID[] = []
      for (const edge of extracted.edges) {
        for (const id of [edge.outV, edge.inV]) {
          const key = idKey(id)
          if (vertexKeys.has(key) || missingKeys.has(key)) {
            continue
          }
          missingKeys.add(key)
          missingEndpoints.push(id)
        }
      }

      if (extracted.edges.length > 0 && missingEndpoints.length === 0) {
        this.nodes = extracted.vertices
        this.edges = extracted.edges
        this.seedKeys = new Set(this.nodes.map((n) => idKey(n.id)))
        this.loading = false
        return
      }

      const fetchIds = [...extracted.vertices.map((v) => v.id), ...missingEndpoints].slice(
        0,
        MAX_GRAPH_NODES,
      )
      this.loading = true
      try {
        const sub = await fetchSubgraph(connId, fetchIds)
        if (seq !== this.seedSeq) {
          return
        }
        if (extracted.edges.length === 0) {
          this.nodes = withEndpointPlaceholders(extracted.vertices, sub.nodes, sub.edges)
          this.edges = sub.edges
        } else {
          this.nodes = withEndpointPlaceholders(extracted.vertices, sub.nodes, extracted.edges)
          this.edges = extracted.edges
        }
        this.seedKeys = new Set(this.nodes.map((n) => idKey(n.id)))
      } catch (err) {
        if (seq !== this.seedSeq) {
          return
        }
        this.nodes = withEndpointPlaceholders(extracted.vertices, [], extracted.edges)
        this.edges = extracted.edges
        this.seedKeys = new Set(this.nodes.map((n) => idKey(n.id)))
        const message = err instanceof Error ? err.message : String(err)
        this.warning = `Could not load edges: ${message}`
      } finally {
        if (seq === this.seedSeq) {
          this.loading = false
        }
      }
    },
    async expand(connId: string, vertex: Vertex) {
      const seq = this.seedSeq
      this.loading = true
      this.error = null
      try {
        const sub = await fetchNeighbors(connId, { id: vertex.id, direction: 'both' })
        if (seq !== this.seedSeq) {
          return
        }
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
        if (seq !== this.seedSeq) {
          return
        }
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        if (seq === this.seedSeq) {
          this.loading = false
        }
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
    applyDetail(detail: ElementDetail) {
      const vertices: Vertex[] = []
      const edges: Edge[] = []
      if (detail.kind === 'vertex' && detail.vertex) {
        vertices.push(detail.vertex.vertex)
        for (const item of [...detail.vertex.outEdges, ...detail.vertex.inEdges]) {
          edges.push(item.edge)
          vertices.push(item.other)
        }
      } else if (detail.kind === 'edge' && detail.edge) {
        edges.push(detail.edge.edge)
        vertices.push(detail.edge.outV, detail.edge.inV)
      }
      if (vertices.length) {
        const byKey = new Map(vertices.map((v) => [idKey(v.id), v]))
        for (const node of this.nodes) {
          const updated = byKey.get(idKey(node.id))
          if (updated) {
            node.label = updated.label
            node.props = updated.props
          }
        }
      }
      if (edges.length) {
        const byKey = new Map(edges.map((e) => [idKey(e.id), e]))
        for (const edge of this.edges) {
          const updated = byKey.get(idKey(edge.id))
          if (updated) {
            edge.label = updated.label
            edge.props = updated.props ?? {}
          }
        }
      }
    },
    reset() {
      this.seedSeq++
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
