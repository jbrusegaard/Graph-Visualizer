import { defineStore } from 'pinia'
import { fetchSchema } from '../api/client'
import type { Schema } from '../api/types'

export type SchemaSelection = { kind: 'vertex' | 'edge'; label: string }

export const useSchemaStore = defineStore('schema', {
  state: () => ({
    schema: null as Schema | null,
    loading: false,
    error: null as string | null,
    selected: null as SchemaSelection | null,
    loadSeq: 0,
  }),
  actions: {
    async load(connId: string) {
      const seq = ++this.loadSeq
      this.loading = true
      this.error = null
      try {
        const schema = await fetchSchema(connId)
        if (seq !== this.loadSeq) {
          return
        }
        this.schema = schema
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
    async refresh(connId: string) {
      await this.load(connId)
    },
    select(kind: 'vertex' | 'edge', label: string) {
      this.selected = { kind, label }
    },
    clearSelection() {
      this.selected = null
    },
    reset() {
      this.loadSeq++
      this.schema = null
      this.selected = null
      this.error = null
      this.loading = false
    },
  },
})
