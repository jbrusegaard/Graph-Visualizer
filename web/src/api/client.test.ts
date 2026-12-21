import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  closeConnectionOnUnload,
  createConnection,
  fetchElements,
  fetchSchema,
  runQuery,
} from './client'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('api client', () => {
  it('createConnection POSTs JSON to /api/connections', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'abc' }))
    vi.stubGlobal('fetch', fetchMock)
    const res = await createConnection({
      url: 'ws://localhost:8182/gremlin',
      username: 'u',
      password: 'p',
    })
    expect(res).toEqual({ id: 'abc' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/connections')
    expect(init.method).toBe('POST')
    expect(init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(init.body)).toEqual({
      url: 'ws://localhost:8182/gremlin',
      username: 'u',
      password: 'p',
    })
  })

  it('fetchElements posts to the connection-scoped elements endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ elements: [], hasMore: false }))
    vi.stubGlobal('fetch', fetchMock)
    await fetchElements('c1', { kind: 'vertex', label: 'person', offset: 0, limit: 50 })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/connections/c1/elements')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      kind: 'vertex',
      label: 'person',
      offset: 0,
      limit: 50,
    })
  })

  it('fetchSchema GETs the schema endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ vertexLabels: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await fetchSchema('c1')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/connections/c1/schema')
    expect(init?.method ?? 'GET').toBe('GET')
  })

  it('throws ApiError carrying the server error message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'boom' }, 502)))
    const err = await fetchSchema('c1').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).message).toBe('boom')
  })

  it('runQuery posts script and options', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ results: [], truncated: false }))
    vi.stubGlobal('fetch', fetchMock)
    await runQuery('c1', { script: 'g.V()', maxResults: 10 })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/connections/c1/query')
    expect(JSON.parse(init.body)).toEqual({ script: 'g.V()', maxResults: 10 })
  })

  it('closeConnectionOnUnload sends a beacon to the close endpoint', () => {
    const sendBeacon = vi.fn().mockReturnValue(true)
    vi.stubGlobal('navigator', { sendBeacon })
    closeConnectionOnUnload('c1')
    expect(sendBeacon).toHaveBeenCalledWith('/api/connections/c1/close')
  })

  it('closeConnectionOnUnload falls back to keepalive fetch when beacons are unavailable', () => {
    vi.stubGlobal('navigator', {})
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    closeConnectionOnUnload('c1')
    expect(fetchMock).toHaveBeenCalledWith('/api/connections/c1/close', {
      method: 'POST',
      keepalive: true,
    })
  })
})
