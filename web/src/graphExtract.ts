import type { Edge, Value, Vertex } from './api/types'
import { idKey } from './id'

export type ExtractedGraph = { vertices: Vertex[]; edges: Edge[]; graphable: boolean }

export function extractGraph(values: Value[]): ExtractedGraph {
  const vertices: Vertex[] = []
  const edges: Edge[] = []
  const seenVertices = new Set<string>()
  const seenEdges = new Set<string>()

  const visit = (value: Value): void => {
    switch (value.type) {
      case 'vertex': {
        if (!value.id) {
          return
        }
        const key = idKey(value.id)
        if (seenVertices.has(key)) {
          return
        }
        seenVertices.add(key)
        vertices.push({ id: value.id, label: value.label ?? '', props: value.props ?? {} })
        return
      }
      case 'edge': {
        if (!value.id || !value.outV || !value.inV) {
          return
        }
        const key = idKey(value.id)
        if (seenEdges.has(key)) {
          return
        }
        seenEdges.add(key)
        edges.push({
          id: value.id,
          label: value.label ?? '',
          outV: value.outV,
          inV: value.inV,
          props: value.props ?? {},
        })
        return
      }
      case 'list':
      case 'set':
      case 'path':
        for (const item of value.items ?? []) {
          visit(item)
        }
        return
      case 'map':
        for (const entry of value.entries ?? []) {
          visit(entry.key)
          visit(entry.value)
        }
        return
    }
  }

  for (const value of values) {
    visit(value)
  }
  return { vertices, edges, graphable: vertices.length > 0 || edges.length > 0 }
}
