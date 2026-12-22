import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useBrowseStore } from './browse'
import * as client from '../api/client'
import type { ElementDetail, GremlinID, PropertyUpdateRequest, Value } from '../api/types'

vi.mock('../api/client', () => ({
  fetchElements: vi.fn(),
  fetchElement: vi.fn(),
  updateProperty: vi.fn(),
}))

const alice: GremlinID = { type: 'string', value: 'alice' }
const bob: GremlinID = { type: 'string', value: 'bob' }
const carol: GremlinID = { type: 'string', value: 'carol' }

function vertexValue(id: GremlinID): Value {
  return {
    type: 'vertex',
    id,
    label: 'gvperson',
    props: { name: [{ type: 'scalar', scalar: { kind: 'string', value: id.value } }] },
  }
}

function detailFor(id: GremlinID): ElementDetail {
  return {
    kind: 'vertex',
    vertex: {
      vertex: { id, label: 'gvperson', props: {} },
      outEdges: [],
      inEdges: [],
    },
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

describe('browse store', () => {
  it('selectLabel loads page 1', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [vertexValue(alice)], hasMore: false })
    const store = useBrowseStore()
    await store.selectLabel('c1', 'vertex', 'gvperson')
    expect(client.fetchElements).toHaveBeenCalledWith('c1', {
      kind: 'vertex',
      label: 'gvperson',
      offset: 0,
      limit: 50,
      search: undefined,
    })
    expect(store.elements).toHaveLength(1)
    expect(store.label).toBe('gvperson')
    expect(store.kind).toBe('vertex')
  })

  it('paginates forward and back with offsets', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [], hasMore: true })
    const store = useBrowseStore()
    store.limit = 2
    await store.selectLabel('c1', 'vertex', 'gvperson')
    await store.loadPage('c1', 2)
    expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
      kind: 'vertex',
      label: 'gvperson',
      offset: 2,
      limit: 2,
      search: undefined,
    })
    expect(store.offset).toBe(2)
    await store.loadPage('c1', 0)
    expect(store.offset).toBe(0)
  })

  it('applySearch resets the offset and passes the search term', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [], hasMore: false })
    const store = useBrowseStore()
    await store.selectLabel('c1', 'vertex', 'gvperson')
    await store.loadPage('c1', 10)
    await store.applySearch('c1', ' Ali ')
    expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
      kind: 'vertex',
      label: 'gvperson',
      offset: 0,
      limit: 50,
      search: 'Ali',
    })
    expect(store.search).toBe('Ali')
    expect(store.offset).toBe(0)
  })

  it('keeps the current page when loading a later page fails', async () => {
    vi.mocked(client.fetchElements)
      .mockResolvedValueOnce({ elements: [vertexValue(alice), vertexValue(bob)], hasMore: true })
      .mockRejectedValueOnce(new Error('next boom'))
    const store = useBrowseStore()
    store.limit = 2
    await store.selectLabel('c1', 'vertex', 'gvperson')
    await store.loadPage('c1', 2)
    expect(store.offset).toBe(0)
    expect(store.elements.map((e) => e.id?.value)).toEqual(['alice', 'bob'])
    expect(store.hasMore).toBe(true)
    expect(store.error).toBe('next boom')
    expect(store.loading).toBe(false)
    expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
      kind: 'vertex',
      label: 'gvperson',
      offset: 2,
      limit: 2,
      search: undefined,
    })
  })

  it('keeps the current search and page when a new search fails', async () => {
    vi.mocked(client.fetchElements)
      .mockResolvedValueOnce({ elements: [vertexValue(alice), vertexValue(bob)], hasMore: true })
      .mockResolvedValueOnce({ elements: [vertexValue(alice)], hasMore: true })
      .mockResolvedValueOnce({ elements: [vertexValue(carol)], hasMore: true })
      .mockRejectedValueOnce(new Error('search boom'))
    const store = useBrowseStore()
    store.limit = 2
    await store.selectLabel('c1', 'vertex', 'gvperson')
    await store.applySearch('c1', ' Ali ')
    await store.loadPage('c1', 2)
    await store.applySearch('c1', ' Bob ')
    expect(store.search).toBe('Ali')
    expect(store.offset).toBe(2)
    expect(store.elements.map((e) => e.id?.value)).toEqual(['carol'])
    expect(store.hasMore).toBe(true)
    expect(store.error).toBe('search boom')
    expect(store.loading).toBe(false)
    expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
      kind: 'vertex',
      label: 'gvperson',
      offset: 0,
      limit: 2,
      search: 'Bob',
    })
  })

  it('selectElement fetches detail and pushes history', async () => {
    vi.mocked(client.fetchElement).mockImplementation(async (_c, req) => detailFor(req.id))
    const store = useBrowseStore()
    await store.selectElement('c1', 'vertex', alice)
    expect(store.detail).toEqual(detailFor(alice))
    expect(store.selected).toEqual({ kind: 'vertex', id: alice, label: undefined })
    expect(store.history).toHaveLength(1)
    expect(store.historyIndex).toBe(0)
  })

  it('back and forward re-fetch and move the history index', async () => {
    vi.mocked(client.fetchElement).mockImplementation(async (_c, req) => detailFor(req.id))
    const store = useBrowseStore()
    await store.selectElement('c1', 'vertex', alice)
    await store.selectElement('c1', 'vertex', bob)
    expect(store.history).toHaveLength(2)
    expect(store.historyIndex).toBe(1)

    await store.back('c1')
    expect(client.fetchElement).toHaveBeenLastCalledWith('c1', { kind: 'vertex', id: alice })
    expect(store.historyIndex).toBe(0)
    expect(store.detail).toEqual(detailFor(alice))

    await store.forward('c1')
    expect(client.fetchElement).toHaveBeenLastCalledWith('c1', { kind: 'vertex', id: bob })
    expect(store.historyIndex).toBe(1)
    expect(store.detail).toEqual(detailFor(bob))
  })

  it('a new selection truncates forward history', async () => {
    vi.mocked(client.fetchElement).mockImplementation(async (_c, req) => detailFor(req.id))
    const store = useBrowseStore()
    await store.selectElement('c1', 'vertex', alice)
    await store.selectElement('c1', 'vertex', bob)
    await store.back('c1')
    await store.selectElement('c1', 'vertex', carol)
    expect(store.history.map((h) => h.id.value)).toEqual(['alice', 'carol'])
    expect(store.historyIndex).toBe(1)
  })

  it('records errors from fetchElements', async () => {
    vi.mocked(client.fetchElements).mockRejectedValue(new Error('elements boom'))
    const store = useBrowseStore()
    await store.selectLabel('c1', 'vertex', 'gvperson')
    expect(store.error).toBe('elements boom')
    expect(store.loading).toBe(false)
  })

  it('resetSelection clears selection, detail, history and error', async () => {
    vi.mocked(client.fetchElement).mockImplementation(async (_c, req) => detailFor(req.id))
    const store = useBrowseStore()
    await store.selectElement('c1', 'vertex', alice)
    store.error = 'old'
    store.resetSelection()
    expect(store.selected).toBeNull()
    expect(store.detail).toBeNull()
    expect(store.history).toEqual([])
    expect(store.historyIndex).toBe(-1)
    expect(store.error).toBeNull()
  })

  it('ignores a stale page response after a newer label load', async () => {
    let resolveA!: (v: { elements: Value[]; hasMore: boolean }) => void
    vi.mocked(client.fetchElements)
      .mockReturnValueOnce(new Promise((r) => { resolveA = r }))
      .mockResolvedValueOnce({ elements: [vertexValue(bob)], hasMore: false })
    const store = useBrowseStore()
    const first = store.selectLabel('c1', 'vertex', 'labelA')
    const second = store.selectLabel('c1', 'vertex', 'labelB')
    await second
    resolveA({ elements: [vertexValue(alice)], hasMore: false })
    await first
    expect(store.label).toBe('labelB')
    expect(store.elements.map((e) => e.id?.value)).toEqual(['bob'])
  })

  it('ignores a stale page response after resetSelection', async () => {
    let resolve!: (v: { elements: Value[]; hasMore: boolean }) => void
    vi.mocked(client.fetchElements).mockReturnValue(new Promise((r) => { resolve = r }))
    const store = useBrowseStore()
    const pending = store.loadPage('c1', 0)
    expect(store.loading).toBe(true)
    store.resetSelection()
    expect(store.loading).toBe(false)
    resolve({ elements: [vertexValue(alice)], hasMore: true })
    await pending
    expect(store.elements).toEqual([])
    expect(store.hasMore).toBe(false)
    expect(store.error).toBeNull()
    expect(store.loading).toBe(false)
  })

  it('ignores a stale page error after resetSelection', async () => {
    let reject!: (err: Error) => void
    vi.mocked(client.fetchElements).mockReturnValue(new Promise((_, r) => { reject = r }))
    const store = useBrowseStore()
    const pending = store.loadPage('c1', 0)
    store.resetSelection()
    reject(new Error('elements boom'))
    await pending
    expect(store.error).toBeNull()
    expect(store.loading).toBe(false)
  })

  it('ignores a stale detail response after resetSelection', async () => {
    let resolve!: (d: ElementDetail) => void
    vi.mocked(client.fetchElement).mockReturnValue(new Promise((r) => { resolve = r }))
    const store = useBrowseStore()
    const pending = store.selectElement('c1', 'vertex', alice)
    store.resetSelection()
    resolve(detailFor(alice))
    await pending
    expect(store.detail).toBeNull()
    expect(store.selected).toBeNull()
    expect(store.history).toEqual([])
  })

  it('updateProperty replaces detail with the returned detail', async () => {
    vi.mocked(client.fetchElement).mockResolvedValue(detailFor(alice))
    const store = useBrowseStore()
    await store.selectElement('c1', 'vertex', alice)
    const updated = detailFor(alice)
    updated.vertex!.vertex.props = {
      name: [{ type: 'scalar', scalar: { kind: 'string', value: 'Alicia' } }],
    }
    vi.mocked(client.updateProperty).mockResolvedValue(updated)
    const update: PropertyUpdateRequest = {
      kind: 'vertex',
      id: alice,
      key: 'name',
      cardinality: 'single',
      values: [{ kind: 'string', value: 'Alicia' }],
    }

    const result = await store.updateProperty('c1', update)

    expect(client.updateProperty).toHaveBeenCalledWith('c1', update)
    expect(result).toEqual(updated)
    expect(store.detail).toEqual(updated)
    expect(store.propertyError).toBeNull()
    expect(store.propertySaving).toBe(false)
  })

  it('updateProperty exposes server errors and keeps detail', async () => {
    vi.mocked(client.fetchElement).mockResolvedValue(detailFor(alice))
    const store = useBrowseStore()
    await store.selectElement('c1', 'vertex', alice)
    const original = store.detail
    vi.mocked(client.updateProperty).mockRejectedValue(new Error('bad value'))

    const result = await store.updateProperty('c1', {
      kind: 'vertex',
      id: alice,
      key: 'name',
      cardinality: 'single',
      values: [{ kind: 'string', value: 'bad' }],
    })

    expect(result).toBeNull()
    expect(store.propertyError).toBe('bad value')
    expect(store.detail).toEqual(original)
    expect(store.propertySaving).toBe(false)
  })

  it('updateProperty ignores a stale response after resetSelection', async () => {
    vi.mocked(client.fetchElement).mockResolvedValue(detailFor(alice))
    const store = useBrowseStore()
    await store.selectElement('c1', 'vertex', alice)
    let resolve!: (detail: ElementDetail) => void
    vi.mocked(client.updateProperty).mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )

    const pending = store.updateProperty('c1', {
      kind: 'vertex',
      id: alice,
      key: 'name',
      cardinality: 'single',
      values: [{ kind: 'string', value: 'Alicia' }],
    })
    expect(store.propertySaving).toBe(true)
    store.resetSelection()
    expect(store.propertySaving).toBe(false)
    resolve(detailFor(alice))

    expect(await pending).toBeNull()
    expect(store.detail).toBeNull()
    expect(store.propertySaving).toBe(false)
  })

  it('updateProperty ignores a stale response after selection change', async () => {
    vi.mocked(client.fetchElement).mockResolvedValue(detailFor(alice))
    const store = useBrowseStore()
    await store.selectElement('c1', 'vertex', alice)
    let resolve!: (detail: ElementDetail) => void
    vi.mocked(client.updateProperty).mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )
    const pending = store.updateProperty('c1', {
      kind: 'vertex',
      id: alice,
      key: 'name',
      cardinality: 'single',
      values: [{ kind: 'string', value: 'Alicia' }],
    })
    const bobDetail = detailFor(bob)
    vi.mocked(client.fetchElement).mockResolvedValueOnce(bobDetail)
    await store.selectElement('c1', 'vertex', bob)
    resolve(detailFor(alice))

    expect(await pending).toBeNull()
    expect(store.detail).toEqual(bobDetail)
    expect(store.propertySaving).toBe(false)
  })

  it('refreshPage reloads without toggling the blocking loading state', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [vertexValue(alice)], hasMore: false })
    const store = useBrowseStore()
    await store.selectLabel('c1', 'vertex', 'gvperson')
    vi.mocked(client.fetchElements).mockClear()
    let resolve!: (result: { elements: Value[]; hasMore: boolean }) => void
    vi.mocked(client.fetchElements).mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )

    const pending = store.refreshPage('c1')

    expect(store.loading).toBe(false)
    resolve({ elements: [vertexValue(bob)], hasMore: false })
    await pending
    expect(store.loading).toBe(false)
    expect(store.elements[0].id?.value).toBe('bob')
  })
})
