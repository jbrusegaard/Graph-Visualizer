import { defineStore } from 'pinia'
import { runQuery } from '../api/client'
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

export const useConsoleStore = defineStore('console', {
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
    async run(connId: string) {
      const script = this.script.trim()
      if (!script) {
        return
      }
      this.running = true
      this.error = null
      this.pushHistory(script)
      try {
        this.result = await runQuery(connId, {
          script,
          timeoutMs: this.timeoutMs,
          maxResults: this.maxResults,
        })
      } catch (err) {
        this.result = null
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        this.running = false
      }
    },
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
  },
})
