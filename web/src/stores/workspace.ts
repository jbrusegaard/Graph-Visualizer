import { defineStore } from 'pinia'
import { runQuery as submitQuery } from '../api/client'
import type { ElementDetail, QueryResult, Value } from '../api/types'
import { patchElementValue } from '../elementPatch'
import { extractGraph } from '../graphExtract'
import { labelScript } from '../queryScripts'
import { useBrowseStore } from './browse'
import { useGraphStore } from './graph'
import { useQueryStore } from './query'
import { useSchemaStore } from './schema'

export type ResultSource = 'query' | 'browse' | null
export type ResultView = 'graph' | 'table' | 'raw'
export type ToggleView = 'graph' | 'table'

function hasGraphValues(values: Value[]): boolean {
  return values.some((el) => el.type === 'vertex' || el.type === 'edge')
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export const useWorkspaceStore = defineStore('workspace', {
  state: () => ({
    source: null as ResultSource,
    view: 'graph' as ResultView,
    preferredView: null as ToggleView | null,
    graphable: false,
    graphBuilt: false,
    generation: 0,
  }),
  actions: {
    reset() {
      this.generation++
      this.source = null
      this.view = 'graph'
      this.preferredView = null
      this.graphable = false
      this.graphBuilt = false
      const query = useQueryStore()
      query.clearResult()
      query.running = false
      useGraphStore().reset()
      useBrowseStore().reset()
      useSchemaStore().clearSelection()
    },
    applyResultGraphability(graphable: boolean) {
      this.graphable = graphable
      if (this.preferredView === 'table') {
        this.view = 'table'
      } else if (graphable) {
        this.view = 'graph'
      } else {
        this.view = 'table'
      }
    },
    async runQuery(connId: string) {
      const query = useQueryStore()
      const script = query.script
      if (script.trim() === '' || query.running) {
        return
      }
      const gen = ++this.generation
      query.pushHistory(script)
      query.running = true
      query.result = null
      query.error = null
      useGraphStore().reset()
      useBrowseStore().resetSelection()
      useSchemaStore().clearSelection()
      this.source = 'query'
      this.graphable = false
      this.graphBuilt = false
      let result: QueryResult | null = null
      try {
        result = await submitQuery(connId, {
          script,
          timeoutMs: query.timeoutMs,
          maxResults: query.maxResults,
        })
      } catch (err) {
        if (gen === this.generation) {
          query.result = null
          query.error = errorMessage(err)
          this.source = null
          this.graphable = false
          this.graphBuilt = false
        }
        return
      } finally {
        if (gen === this.generation) {
          query.running = false
        }
      }
      if (gen !== this.generation || result === null) {
        return
      }
      query.result = result
      this.applyResultGraphability(extractGraph(result.results).graphable)
      if (this.view === 'graph') {
        await this.ensureGraph(connId)
      }
    },
    async runLabel(connId: string, kind: 'vertex' | 'edge', label: string, source: string) {
      const query = useQueryStore()
      const browse = useBrowseStore()
      const gen = ++this.generation
      query.running = false
      query.result = null
      query.error = null
      query.script = labelScript(source, kind, label)
      useGraphStore().reset()
      browse.resetSelection()
      this.source = 'browse'
      this.graphable = false
      this.graphBuilt = false
      await browse.selectLabel(connId, kind, label)
      if (gen !== this.generation) {
        return
      }
      this.graphable = hasGraphValues(browse.elements)
      this.applyResultGraphability(this.graphable)
      if (this.view === 'graph') {
        await this.ensureGraph(connId)
      }
    },
    async browsePageChanged(connId: string) {
      if (this.source !== 'browse') {
        return
      }
      const browse = useBrowseStore()
      this.graphable = hasGraphValues(browse.elements)
      if (this.view === 'graph' && !this.graphable) {
        this.view = 'table'
      }
      this.graphBuilt = false
      useGraphStore().reset()
      if (this.view === 'graph' && this.graphable) {
        await this.ensureGraph(connId)
      }
    },
    async setView(view: ResultView, connId?: string) {
      if (view === 'graph' && !this.graphable) {
        return
      }
      this.view = view
      if (view === 'graph' || view === 'table') {
        this.preferredView = view
      }
      if (view === 'graph' && connId) {
        await this.ensureGraph(connId)
      }
    },
    async propertyUpdated(connId: string, detail: ElementDetail) {
      useGraphStore().applyDetail(detail)
      if (this.source === 'query') {
        const query = useQueryStore()
        if (query.result) {
          query.result = {
            ...query.result,
            results: query.result.results.map((value) => patchElementValue(value, detail)),
          }
        }
      } else if (this.source === 'browse') {
        await useBrowseStore().refreshPage(connId)
      }
    },
    async ensureGraph(connId: string) {
      if (this.graphBuilt || !this.graphable || this.source === null) {
        return
      }
      const values =
        this.source === 'query'
          ? (useQueryStore().result?.results ?? [])
          : useBrowseStore().elements
      this.graphBuilt = true
      await useGraphStore().seedFromResults(connId, values)
    },
  },
})
