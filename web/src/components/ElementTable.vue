<script setup lang="ts">
import { computed } from 'vue'
import ValueView from './ValueView.vue'
import { idKey } from '../id'
import type { GremlinID, Value } from '../api/types'

const props = defineProps<{
  elements: Value[]
  kind: 'vertex' | 'edge'
  selectedKey: string | null
}>()

const emit = defineEmits<{
  (e: 'select', element: Value): void
  (e: 'navigate', payload: { kind: 'vertex' | 'edge'; id: GremlinID }): void
}>()

const NUMERIC_KINDS = new Set(['int', 'long', 'bigint', 'double'])

function isNumericValue(value: Value): boolean {
  return (
    value.type === 'scalar' &&
    value.scalar !== null &&
    value.scalar !== undefined &&
    NUMERIC_KINDS.has(value.scalar.kind)
  )
}

const columns = computed(() => {
  const keys = new Set<string>()
  for (const el of props.elements) {
    for (const key of Object.keys(el.props || {})) {
      keys.add(key)
    }
  }
  return Array.from(keys).sort()
})

const numericColumns = computed(() => {
  const result = new Set<string>()
  for (const col of columns.value) {
    const values: Value[] = []
    for (const el of props.elements) {
      values.push(...(el.props?.[col] || []))
    }
    if (values.length > 0 && values.every(isNumericValue)) {
      result.add(col)
    }
  }
  return result
})

function rowKey(el: Value): string {
  return el.id ? idKey(el.id) : ''
}
</script>

<template>
  <div class="table-wrap">
    <table class="element-table">
      <thead>
        <tr>
          <th>id</th>
          <th>{{ kind === 'edge' ? 'edge' : 'label' }}</th>
          <th
            v-for="col in columns"
            :key="col"
            :class="{ numeric: numericColumns.has(col) }"
          >
            {{ col }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="el in elements"
          :key="rowKey(el)"
          :class="{ selected: rowKey(el) === selectedKey }"
          @click="emit('select', el)"
        >
          <td class="mono id-cell">{{ el.id?.value }}</td>
          <td class="label-cell">
            <template v-if="kind === 'edge'">
              <span class="mono edge-label">{{ el.label }}</span>
              <span class="mono edge-endpoints">{{ el.outV?.value }} → {{ el.inV?.value }}</span>
            </template>
            <span v-else class="mono label-text">{{ el.label }}</span>
          </td>
          <td
            v-for="col in columns"
            :key="col"
            :class="{ numeric: numericColumns.has(col) }"
          >
            <span class="cell-values">
              <ValueView
                v-for="(v, i) in el.props?.[col] || []"
                :key="i"
                :value="v"
                compact
                @navigate="(p) => emit('navigate', p)"
              />
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.table-wrap {
  flex: 0 1 auto;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-panel);
}

.element-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--text-sm);
}

.element-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  text-align: left;
  padding: 7px 10px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--fg-muted);
  white-space: nowrap;
}

.element-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}

.element-table tbody tr:last-child td {
  border-bottom: 0;
}

.element-table th.numeric,
.element-table td.numeric {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.element-table tbody tr {
  cursor: pointer;
}

.element-table tbody tr:hover {
  background: var(--bg-inset);
}

.element-table tbody tr.selected {
  background: var(--accent-soft);
}

.element-table tbody tr.selected td:first-child {
  box-shadow: inset 2px 0 0 var(--accent);
}

.cell-values {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: flex-start;
  min-width: 0;
  max-width: 100%;
}

.element-table td :deep(.scalar) {
  white-space: nowrap;
}

.id-cell {
  white-space: nowrap;
  color: var(--fg-muted);
}

.label-cell {
  white-space: nowrap;
}

.edge-endpoints {
  display: block;
  margin-top: 1px;
  color: var(--fg-muted);
  font-size: var(--text-xs);
  font-weight: 400;
  white-space: normal;
  overflow-wrap: anywhere;
}

.label-text {
  color: var(--fg);
}
</style>
