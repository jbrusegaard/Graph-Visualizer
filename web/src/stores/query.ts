import { defineStore } from 'pinia'
import type { QueryResult } from '../api/types'

const HISTORY_KEY = 'gremlin-viewer.console-history'
const MAX_HISTORY = 50

function loadHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_HISTORY)
      : []
  } catch {
    return []
  }
}

function persistHistory(history: string[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history))
  } catch {
    // storage unavailable
  }
}

export const useQueryStore = defineStore('query', {
  state: () => ({
    script: '',
    history: loadHistory(),
    timeoutMs: 30000,
    maxResults: 1000,
    running: false,
    result: null as QueryResult | null,
    error: null as string | null,
  }),
  actions: {
    pushHistory(script: string) {
      const next = [script, ...this.history.filter((h) => h !== script)].slice(0, MAX_HISTORY)
      this.history = next
      persistHistory(next)
    },
    useHistory(index: number) {
      const script = this.history[index]
      if (script !== undefined) {
        this.script = script
      }
    },
    clearHistory() {
      this.history = []
      persistHistory([])
    },
    clearResult() {
      this.result = null
      this.error = null
    },
  },
})
