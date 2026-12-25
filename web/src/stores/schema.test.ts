import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSchemaStore } from './schema'
import * as client from '../api/client'
import type { Schema } from '../api/types'

vi.mock('../api/client', () => ({ fetchSchema: vi.fn() }))

const schema: Schema = {
  vertexLabels: [{ label: 'gvperson', count: 3 }],
  edgeLabels: [{ label: 'gvknows', count: null }],
  vertexPropertyKeys: ['name'],
  edgePropertyKeys: ['weight'],
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

describe('schema store', () => {
  it('load stores the schema', async () => {
    vi.mocked(client.fetchSchema).mockResolvedValue(schema)
    const store = useSchemaStore()
    await store.load('c1')
    expect(client.fetchSchema).toHaveBeenCalledWith('c1')
    expect(store.schema).toEqual(schema)
    expect(store.loading).toBe(false)
    expect(store.error).toBeNull()
  })

  it('select updates the selection', () => {
    const store = useSchemaStore()
    store.select('vertex', 'gvperson')
    expect(store.selected).toEqual({ kind: 'vertex', label: 'gvperson' })
  })

  it('clearSelection clears the selected label', () => {
    const store = useSchemaStore()
    store.select('vertex', 'gvperson')
    store.clearSelection()
    expect(store.selected).toBeNull()
  })

  it('load failure sets error and clears loading', async () => {
    vi.mocked(client.fetchSchema).mockRejectedValue(new Error('schema boom'))
    const store = useSchemaStore()
    await store.load('c1')
    expect(store.error).toBe('schema boom')
    expect(store.loading).toBe(false)
    expect(store.schema).toBeNull()
  })

  it('ignores a stale load response after reset', async () => {
    let resolve!: (value: Schema) => void
    vi.mocked(client.fetchSchema).mockReturnValue(new Promise((r) => { resolve = r }))
    const store = useSchemaStore()
    const pending = store.load('old')
    store.reset()
    resolve(schema)
    await pending
    expect(store.schema).toBeNull()
    expect(store.loading).toBe(false)
  })
})
