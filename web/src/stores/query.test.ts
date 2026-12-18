import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useQueryStore } from './query'

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

describe('query store', () => {
  it('loads persisted history from the console-history localStorage key', () => {
    localStorage.setItem('gremlin-viewer.console-history', JSON.stringify(['g.V()']))
    expect(useQueryStore().history).toEqual(['g.V()'])
  })

  it('pushHistory prepends, dedupes, caps at 50 and persists', () => {
    const store = useQueryStore()
    store.pushHistory('g.V()')
    store.pushHistory('g.E()')
    store.pushHistory('g.V()')
    expect(store.history).toEqual(['g.V()', 'g.E()'])
    for (let i = 0; i < 60; i++) store.pushHistory(`g.V().limit(${i})`)
    expect(store.history).toHaveLength(50)
    expect(JSON.parse(localStorage.getItem('gremlin-viewer.console-history') ?? '[]')).toEqual(store.history)
  })

  it('useHistory sets the script and clearHistory empties and persists', () => {
    const store = useQueryStore()
    store.pushHistory('g.V()')
    store.pushHistory('g.E()')
    store.useHistory(1)
    expect(store.script).toBe('g.V()')
    store.clearHistory()
    expect(store.history).toEqual([])
    expect(JSON.parse(localStorage.getItem('gremlin-viewer.console-history') ?? '[]')).toEqual([])
  })

  it('clearResult clears result and error but keeps script and history', () => {
    const store = useQueryStore()
    store.script = 'g.V()'
    store.pushHistory('g.V()')
    store.result = { results: [], truncated: false }
    store.error = 'boom'
    store.clearResult()
    expect(store.result).toBeNull()
    expect(store.error).toBeNull()
    expect(store.script).toBe('g.V()')
    expect(store.history).toEqual(['g.V()'])
  })
})
