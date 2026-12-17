import { defineStore } from 'pinia'
import { closeConnection, createConnection } from '../api/client'

export type ConnectionProfile = {
  id: string
  name: string
  url: string
  username?: string
  traversalSource?: string
  insecureSkipVerify?: boolean
}

const STORAGE_KEY = 'gremlin-viewer.profiles'

function loadProfiles(): ConnectionProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as ConnectionProfile[]) : []
  } catch {
    return []
  }
}

function persistProfiles(profiles: ConnectionProfile[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles))
  } catch {
    // storage unavailable (private mode, quota)
  }
}

export const useConnectionsStore = defineStore('connections', {
  state: () => ({
    profiles: loadProfiles(),
    // Passwords live in memory for the session only and are never persisted.
    passwords: {} as Record<string, string>,
    activeId: null as string | null,
    activeProfile: null as ConnectionProfile | null,
    status: 'disconnected' as 'disconnected' | 'connecting' | 'connected',
    error: null as string | null,
  }),
  actions: {
    saveProfile(profile: ConnectionProfile) {
      const idx = this.profiles.findIndex((p) => p.id === profile.id)
      if (idx >= 0) {
        this.profiles[idx] = profile
      } else {
        this.profiles.push(profile)
      }
      persistProfiles(this.profiles)
    },
    removeProfile(profileId: string) {
      this.profiles = this.profiles.filter((p) => p.id !== profileId)
      delete this.passwords[profileId]
      persistProfiles(this.profiles)
    },
    setPassword(profileId: string, password: string) {
      this.passwords[profileId] = password
    },
    async connect(profile: ConnectionProfile) {
      this.status = 'connecting'
      this.error = null
      try {
        const password = this.passwords[profile.id]
        const res = await createConnection({
          url: profile.url,
          username: profile.username || undefined,
          password: password || undefined,
          traversalSource: profile.traversalSource || undefined,
          insecureSkipVerify: profile.insecureSkipVerify || undefined,
        })
        this.activeId = res.id
        this.activeProfile = profile
        this.status = 'connected'
        this.saveProfile(profile)
      } catch (err) {
        this.activeId = null
        this.activeProfile = null
        this.status = 'disconnected'
        this.error = err instanceof Error ? err.message : String(err)
      }
    },
    async disconnect() {
      const id = this.activeId
      this.activeId = null
      this.activeProfile = null
      this.status = 'disconnected'
      if (id) {
        try {
          await closeConnection(id)
        } catch {
          // best effort
        }
      }
    },
  },
})
