import { defineStore } from 'pinia'
import { fetchElement, fetchElements, updateProperty as submitPropertyUpdate } from '../api/client'
import type { ElementDetail, GremlinID, PropertyUpdateRequest, Value } from '../api/types'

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
    propertySaving: false,
    propertyError: null as string | null,
    history: [] as BrowseSelection[],
    historyIndex: -1,
    loadSeq: 0,
    selectionSeq: 0,
  }),
  actions: {
    async selectLabel(connId: string, kind: 'vertex' | 'edge', label: string) {
      this.kind = kind
      this.label = label
      this.search = ''
      this.offset = 0
      this.elements = []
      this.hasMore = false
      this.resetSelection()
      await this.loadPage(connId, 0)
    },
    resetSelection() {
      this.selectionSeq++
      this.loadSeq++
      this.loading = false
      this.selected = null
      this.detail = null
      this.detailLoading = false
      this.propertySaving = false
      this.propertyError = null
      this.history = []
      this.historyIndex = -1
      this.error = null
    },
    async loadPage(connId: string, offset?: number, search?: string, background = false) {
      const requestedOffset = offset !== undefined ? offset : this.offset
      const requestedSearch = search !== undefined ? search : this.search
      const seq = ++this.loadSeq
      if (!background) {
        this.loading = true
      }
      this.error = null
      try {
        const res = await fetchElements(connId, {
          kind: this.kind,
          label: this.label,
          offset: requestedOffset,
          limit: this.limit,
          search: requestedSearch || undefined,
        })
        if (seq !== this.loadSeq) {
          return
        }
        this.offset = requestedOffset
        this.search = requestedSearch
        this.elements = res.elements
        this.hasMore = res.hasMore
      } catch (err) {
        if (seq !== this.loadSeq) {
          return
        }
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        if (seq === this.loadSeq) {
          this.loading = false
        }
      }
    },
    async refreshPage(connId: string) {
      await this.loadPage(connId, this.offset, this.search, true)
    },
    async applySearch(connId: string, text: string) {
      await this.loadPage(connId, 0, text.trim())
    },
    async selectElement(connId: string, kind: 'vertex' | 'edge', id: GremlinID, label?: string) {
      const seq = ++this.selectionSeq
      this.selected = { kind, id, label }
      this.detailLoading = true
      this.propertySaving = false
      this.propertyError = null
      this.error = null
      try {
        const detail = await fetchElement(connId, { kind, id })
        if (seq !== this.selectionSeq) {
          return
        }
        this.detail = detail
        const current = this.history[this.historyIndex]
        if (!current || current.kind !== kind || !sameID(current.id, id)) {
          this.history = this.history.slice(0, this.historyIndex + 1)
          this.history.push({ kind, id, label })
          this.historyIndex = this.history.length - 1
        }
      } catch (err) {
        if (seq !== this.selectionSeq) {
          return
        }
        this.detail = null
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        if (seq === this.selectionSeq) {
          this.detailLoading = false
        }
      }
    },
    async navigateHistory(connId: string, index: number) {
      const entry = this.history[index]
      if (!entry) {
        return
      }
      const seq = ++this.selectionSeq
      this.selected = entry
      this.detailLoading = true
      this.propertySaving = false
      this.propertyError = null
      this.error = null
      try {
        const detail = await fetchElement(connId, { kind: entry.kind, id: entry.id })
        if (seq !== this.selectionSeq) {
          return
        }
        this.detail = detail
        this.historyIndex = index
      } catch (err) {
        if (seq !== this.selectionSeq) {
          return
        }
        this.error = err instanceof Error ? err.message : String(err)
      } finally {
        if (seq === this.selectionSeq) {
          this.detailLoading = false
        }
      }
    },
    async updateProperty(
      connId: string,
      update: PropertyUpdateRequest,
    ): Promise<ElementDetail | null> {
      const seq = this.selectionSeq
      this.propertySaving = true
      this.propertyError = null
      try {
        const detail = await submitPropertyUpdate(connId, update)
        if (seq !== this.selectionSeq) {
          return null
        }
        this.detail = detail
        return detail
      } catch (err) {
        if (seq === this.selectionSeq) {
          this.propertyError = err instanceof Error ? err.message : String(err)
        }
        return null
      } finally {
        if (seq === this.selectionSeq) {
          this.propertySaving = false
        }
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
      this.loadSeq++
      this.selectionSeq++
      this.kind = 'vertex'
      this.label = ''
      this.offset = 0
      this.search = ''
      this.elements = []
      this.hasMore = false
      this.loading = false
      this.selected = null
      this.detail = null
      this.detailLoading = false
      this.propertySaving = false
      this.propertyError = null
      this.history = []
      this.historyIndex = -1
      this.error = null
    },
  },
})
