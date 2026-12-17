import { defineStore } from 'pinia'
import { fetchElement, fetchElements } from '../api/client'
import type { ElementDetail, GremlinID, Value } from '../api/types'

export type BrowseSelection = { kind: 'vertex' | 'edge'; id: GremlinID; label?: string }

function sameID(a: GremlinID, b: GremlinID): boolean {
  return a.type === b.type && a.value === b.value
}

export const useBrowseStore = defineStore('browse', {
  state: () => ({
    kind: 'vertex' as 'vertex' | 'edge',
    label: '',
    limit: 50,
    offset: 0,
    search: '',
    elements: [] as Value[],
    hasMore: false,
    loading: false,
    error: null as string | null,
    selected: null as BrowseSelection | null,
    detail: null as ElementDetail | null,
    detailLoading: false,
    history: [] as BrowseSelection[],
    historyIndex: -1,
  }),
  actions: {
    async selectLabel(connId: string, kind: 'vertex' | 'edge', label: string) {
      this.kind = kind
      this.label = label
      this.search = ''
      this.offset = 0
      this.elements = []
      this.hasMore = false
      this.selected = null
      this.detail = null
      this.history = []
      this.historyIndex = -1
      await this.loadPage(connId, 0)
    },
    async loadPage(connId: string, offset?: number) {
      if (offset !== undefined) {
        this.offset = offset
      }
      this.loading = true
      this.error = null
      try {
        const res = await fetchElements(connId, {
          kind: this.kind,
          label: this.label,
          offset: this.offset,
          limit: this.limit,
          search: this.search || undefined,
        })
        this.elements = res.elements
        this.hasMore = res.hasMore
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        this.loading = false
      }
    },
    async applySearch(connId: string, text: string) {
      this.search = text.trim()
      this.offset = 0
      await this.loadPage(connId, 0)
    },
    async selectElement(connId: string, kind: 'vertex' | 'edge', id: GremlinID, label?: string) {
      this.selected = { kind, id, label }
      this.detailLoading = true
      this.error = null
      try {
        const detail = await fetchElement(connId, { kind, id })
        this.detail = detail
        const current = this.history[this.historyIndex]
        if (!current || current.kind !== kind || !sameID(current.id, id)) {
          this.history = this.history.slice(0, this.historyIndex + 1)
          this.history.push({ kind, id, label })
          this.historyIndex = this.history.length - 1
        }
      } catch (err) {
        this.detail = null
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        this.detailLoading = false
      }
    },
    async navigateHistory(connId: string, index: number) {
      const entry = this.history[index]
      if (!entry) {
        return
      }
      this.selected = entry
      this.detailLoading = true
      this.error = null
      try {
        this.detail = await fetchElement(connId, { kind: entry.kind, id: entry.id })
        this.historyIndex = index
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        this.detailLoading = false
      }
    },
    async back(connId: string) {
      if (this.historyIndex <= 0) {
        return
      }
      await this.navigateHistory(connId, this.historyIndex - 1)
    },
    async forward(connId: string) {
      if (this.historyIndex >= this.history.length - 1) {
        return
      }
      await this.navigateHistory(connId, this.historyIndex + 1)
    },
    reset() {
      this.kind = 'vertex'
      this.label = ''
      this.offset = 0
      this.search = ''
      this.elements = []
      this.hasMore = false
      this.selected = null
      this.detail = null
      this.history = []
      this.historyIndex = -1
      this.error = null
    },
  },
})
