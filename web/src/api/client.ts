import type {
  ConnectionRequest,
  ElementDetail,
  ElementRequest,
  ElementsRequest,
  ElementsResult,
  GremlinID,
  NeighborsRequest,
  PropertyUpdateRequest,
  QueryRequest,
  QueryResult,
  Schema,
  Subgraph,
} from './types'

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    // 204 responses and non-JSON errors have no body
  }
  if (!res.ok) {
    let message = `request failed (${res.status})`
    if (body && typeof body === 'object' && 'error' in body) {
      message = String((body as { error: unknown }).error)
    }
    throw new ApiError(message, res.status)
  }
  return body as T
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function connPath(connId: string, suffix: string): string {
  return `/api/connections/${encodeURIComponent(connId)}/${suffix}`
}

export function createConnection(req: ConnectionRequest): Promise<{ id: string }> {
  return post('/api/connections', req)
}

export function closeConnection(connId: string): Promise<void> {
  return request<void>(connPath(connId, 'close'), { method: 'POST' })
}

export function closeConnectionOnUnload(connId: string): void {
  const path = connPath(connId, 'close')
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    navigator.sendBeacon(path)
    return
  }
  void fetch(path, { method: 'POST', keepalive: true }).catch(() => {})
}

export function fetchSchema(connId: string): Promise<Schema> {
  return request(connPath(connId, 'schema'))
}

export function fetchElements(connId: string, req: ElementsRequest): Promise<ElementsResult> {
  return post(connPath(connId, 'elements'), req)
}

export function fetchElement(connId: string, req: ElementRequest): Promise<ElementDetail> {
  return post(connPath(connId, 'element'), req)
}

export function updateProperty(connId: string, req: PropertyUpdateRequest): Promise<ElementDetail> {
  return post(connPath(connId, 'element/property'), req)
}

export function fetchNeighbors(connId: string, req: NeighborsRequest): Promise<Subgraph> {
  return post(connPath(connId, 'neighbors'), req)
}

export function fetchSubgraph(connId: string, ids: GremlinID[]): Promise<Subgraph> {
  return post(connPath(connId, 'subgraph'), { ids })
}

export function runQuery(connId: string, req: QueryRequest): Promise<QueryResult> {
  return post(connPath(connId, 'query'), req)
}
