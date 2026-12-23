export type GremlinID = { type: 'string' | 'int' | 'long' | 'uuid' | 'other'; value: string }

export type Scalar = {
  kind: 'string' | 'int' | 'long' | 'bigint' | 'double' | 'bool' | 'date' | 'uuid' | 'null' | 'other'
  value: unknown
}

export type Value = {
  type: 'vertex' | 'edge' | 'vertexProperty' | 'property' | 'map' | 'list' | 'set' | 'path' | 'scalar'
  scalar?: Scalar
  id?: GremlinID
  label?: string
  props?: Record<string, Value[]>
  outV?: GremlinID
  inV?: GremlinID
  key?: string
  propValue?: Value
  entries?: { key: Value; value: Value }[]
  items?: Value[]
  labels?: string[][]
}

export type Vertex = { id: GremlinID; label: string; props: Record<string, Value[]> }

export type Edge = {
  id: GremlinID
  label: string
  outV: GremlinID
  inV: GremlinID
  props?: Record<string, Value[]>
}

export type LabelCount = { label: string; count: number | null }

export type Schema = {
  vertexLabels: LabelCount[]
  edgeLabels: LabelCount[]
  vertexPropertyKeys: string[]
  edgePropertyKeys: string[]
  warnings?: string[]
}

export type ElementsRequest = {
  kind: 'vertex' | 'edge'
  label: string
  offset: number
  limit: number
  search?: string
}

export type ElementsResult = { elements: Value[]; hasMore: boolean }

export type ElementDetail = {
  kind: 'vertex' | 'edge'
  vertex?: VertexDetail
  edge?: EdgeDetail
}

export type VertexDetail = {
  vertex: Vertex
  outEdges: EdgeWithNeighbor[]
  inEdges: EdgeWithNeighbor[]
}

export type EdgeWithNeighbor = { edge: Edge; other: Vertex; dir: 'out' | 'in' }

export type EdgeDetail = { edge: Edge; outV: Vertex; inV: Vertex }

export type NeighborsRequest = {
  id: GremlinID
  direction: 'out' | 'in' | 'both'
  labels?: string[]
}

export type Subgraph = { nodes: Vertex[]; edges: Edge[] }

export type QueryRequest = {
  script: string
  bindings?: Record<string, unknown>
  timeoutMs?: number
  maxResults?: number
}

export type QueryResult = { results: Value[]; truncated: boolean }

export type ConnectionRequest = {
  url: string
  username?: string
  password?: string
  traversalSource?: string
  insecureSkipVerify?: boolean
}

export type ElementRequest = { kind: 'vertex' | 'edge'; id: GremlinID }

export type EditableScalarKind = 'string' | 'int' | 'long' | 'double' | 'bool' | 'date' | 'uuid'

export type PropertyCardinality = 'single' | 'set' | 'list'

export type PropertyValueInput = { kind: EditableScalarKind; value: string | boolean }

export type PropertyUpdateRequest = {
  kind: 'vertex' | 'edge'
  id: GremlinID
  key: string
  cardinality: PropertyCardinality
  values: PropertyValueInput[]
}
