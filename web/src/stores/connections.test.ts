import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useConnectionsStore, type ConnectionProfile } from './connections'
import * as client from '../api/client'

vi.mock('../api/client', () => ({
  createConnection: vi.fn(),
  closeConnection: vi.fn(),
}))

const profile: ConnectionProfile = {
  id: 'p1',
  name: 'Local',
  url: 'ws://localhost:8182/gremlin',
  username: 'u',
  traversalSource: 'g',
  insecureSkipVerify: false,
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  vi.clearAllMocks()
})

describe('connections store', () => {
  it('connects, stores the active id and persists the profile without the password', async () => {
    vi.mocked(client.createConnection).mockResolvedValue({ id: 'conn-1' })
    const store = useConnectionsStore()
    store.setPassword('p1', 'secret')
    await store.connect(profile)
    expect(store.status).toBe('connected')
    expect(store.activeId).toBe('conn-1')
    expect(store.error).toBeNull()
    expect(client.createConnection).toHaveBeenCalledWith({
      url: profile.url,
      username: 'u',
      password: 'secret',
      traversalSource: 'g',
      insecureSkipVerify: undefined,
    })
    const persisted = JSON.parse(localStorage.getItem('gremlin-viewer.profiles') ?? '[]')
    expect(persisted).toEqual([profile])
    expect(JSON.stringify(persisted)).not.toContain('secret')
  })

  it('records the error and stays disconnected on failure', async () => {
    vi.mocked(client.createConnection).mockRejectedValue(new Error('dial boom'))
    const store = useConnectionsStore()
    await store.connect(profile)
    expect(store.status).toBe('disconnected')
    expect(store.activeId).toBeNull()
    expect(store.error).toBe('dial boom')
  })

  it('disconnect closes the active connection', async () => {
    vi.mocked(client.createConnection).mockResolvedValue({ id: 'conn-1' })
    vi.mocked(client.closeConnection).mockResolvedValue(undefined)
    const store = useConnectionsStore()
    await store.connect(profile)
    await store.disconnect()
    expect(client.closeConnection).toHaveBeenCalledWith('conn-1')
    expect(store.status).toBe('disconnected')
    expect(store.activeId).toBeNull()
  })
})
