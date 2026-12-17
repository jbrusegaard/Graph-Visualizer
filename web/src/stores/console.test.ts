import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useConsoleStore } from './console'
import * as client from '../api/client'
import type { QueryResult } from '../api/types'

vi.mock('../api/client', () => ({ runQuery: vi.fn() }))

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  vi.clearAllMocks()
})

describe('console store', () => {
  it('run calls runQuery with defaults, stores the result and prepends history', async () => {
    const result: QueryResult = {
      results: [{ type: 'scalar', scalar: { kind: 'long', value: '3' } }],
      truncated: false,
    }
    vi.mocked(client.runQuery).mockResolvedValue(result)
    const store = useConsoleStore()
    store.script = 'g.V().count()'
    await store.run('c1')
    expect(client.runQuery).toHaveBeenCalledWith('c1', {
      script: 'g.V().count()',
      timeoutMs: 30000,
      maxResults: 1000,
    })
    expect(store.result).toEqual(result)
    expect(store.error).toBeNull()
    expect(store.running).toBe(false)
    expect(store.history).toEqual(['g.V().count()'])
    expect(JSON.parse(localStorage.getItem('gremlin-viewer.console-history') ?? '[]')).toEqual([
      'g.V().count()',
    ])
  })

  it('run failure sets error, clears result and keeps the attempted script in history', async () => {
    vi.mocked(client.runQuery).mockRejectedValue(new Error('syntax error'))
    const store = useConsoleStore()
    store.script = 'g.V().nope()'
    await store.run('c1')
    expect(store.error).toBe('syntax error')
    expect(store.result).toBeNull()
    expect(store.history).toEqual(['g.V().nope()'])
  })

  it('blank scripts do not run', async () => {
    const store = useConsoleStore()
    store.script = '   '
    await store.run('c1')
    expect(client.runQuery).not.toHaveBeenCalled()
  })

  it('useHistory sets the script and clearHistory empties and persists', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [], truncated: false })
    const store = useConsoleStore()
    store.script = 'g.V().count()'
    await store.run('c1')
    store.script = 'g.E().count()'
    await store.run('c1')
    expect(store.history).toEqual(['g.E().count()', 'g.V().count()'])
    store.useHistory(1)
    expect(store.script).toBe('g.V().count()')
    store.clearHistory()
    expect(store.history).toEqual([])
    expect(JSON.parse(localStorage.getItem('gremlin-viewer.console-history') ?? '[]')).toEqual([])
  })
})
