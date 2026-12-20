import type { Edge, Vertex } from './api/types'
import { labelColor } from './colors'
import { displayName } from './display'
import { idKey } from './id'
import type { ResolvedTheme } from './theme'

export const MAX_GRAPH_NODES = 500
export const MAX_LABEL_CHARS = 32

export type GraphLayout = 'fcose' | 'concentric' | 'grid'

export interface GraphElementModel {
  id: string
  label: string
  color?: string
  kind?: 'vertex'
  source?: string
  target?: string
}

export function graphLabel(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= MAX_LABEL_CHARS) {
    return flat
  }
  return `${flat.slice(0, MAX_LABEL_CHARS - 1)}…`
}

export function visibleGraphNodes(nodes: Vertex[]): Vertex[] {
  return nodes.slice(0, MAX_GRAPH_NODES)
}

export function graphLabelCounts(
  nodes: Vertex[],
  theme: ResolvedTheme = 'light',
): Array<{ label: string; count: number; color: string }> {
  const counts = new Map<string, number>()
  for (const node of visibleGraphNodes(nodes)) {
    counts.set(node.label, (counts.get(node.label) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, count]) => ({ label, count, color: labelColor(label, theme) }))
}

export function buildGraphElements(
  nodes: Vertex[],
  edges: Edge[],
  theme: ResolvedTheme = 'light',
): GraphElementModel[] {
  const visibleNodes = visibleGraphNodes(nodes)
  const nodeByKey = new Map<string, Vertex>()
  const nodeIds = new Set<string>()
  const elements: GraphElementModel[] = []

  for (const node of visibleNodes) {
    const key = idKey(node.id)
    nodeByKey.set(key, node)
    nodeIds.add(key)
    elements.push({
      id: key,
      label: graphLabel(displayName(node.props, node.id)),
      color: labelColor(node.label, theme),
      kind: 'vertex',
    })
  }

  for (const edge of edges) {
    const source = idKey(edge.outV)
    const target = idKey(edge.inV)
    if (!nodeIds.has(source) || !nodeIds.has(target)) {
      continue
    }
    const sourceVertex = nodeByKey.get(source)
    elements.push({
      id: `edge:${idKey(edge.id)}`,
      label: graphLabel(edge.label),
      color: labelColor(sourceVertex?.label ?? '', theme),
      source,
      target,
    })
  }

  return elements
}
