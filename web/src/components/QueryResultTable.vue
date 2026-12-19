<script setup lang="ts">
import { computed } from 'vue'
import { flattenResults } from '../consoleResult'
import { idKey } from '../id'
import ValueView from './ValueView.vue'
import type { GremlinID, Value } from '../api/types'

type SelectPayload = { kind: 'vertex' | 'edge'; id: GremlinID; label?: string }

const props = defineProps<{
  results: Value[]
  selectedKey: string | null
}>()

const emit = defineEmits<{ (e: 'select', payload: SelectPayload): void }>()

const table = computed(() => flattenResults(props.results))

const SHORT_COLUMNS = new Set(['id', 'label', 'outV', 'inV'])
const NUMERIC_KINDS = new Set(['int', 'long', 'bigint', 'double'])

function isNumericCell(cell: Value): boolean {
  return (
    cell.type === 'scalar' &&
    cell.scalar !== null &&
    cell.scalar !== undefined &&
    NUMERIC_KINDS.has(cell.scalar.kind)
  )
}

function isNullCell(cell: Value): boolean {
  return cell.type === 'scalar' && cell.scalar?.kind === 'null'
}

const numericColumns = computed(() => {
  const result = new Set<number>()
  table.value.columns.forEach((_, ci) => {
    const cells = table.value.rows.map((row) => row[ci])
    const nonNull = cells.filter((cell) => !isNullCell(cell))
    if (nonNull.length > 0 && nonNull.every(isNumericCell)) {
      result.add(ci)
    }
  })
  return result
})

// flattenResults preserves result order, so row i corresponds to props.results[i].
function elementAt(i: number): SelectPayload | null {
  const result = props.results[i]
  if (!result || (result.type !== 'vertex' && result.type !== 'edge') || !result.id) {
    return null
  }
  return { kind: result.type, id: result.id, label: result.label }
}

function isSelected(i: number): boolean {
  const element = elementAt(i)
  return element !== null && idKey(element.id) === props.selectedKey
}

function onRowClick(i: number, event: MouseEvent): void {
  if ((event.target as Element | null)?.closest?.('button')) {
    return
  }
  const element = elementAt(i)
  if (element) {
    emit('select', element)
  }
}

function onNavigate(payload: { kind: 'vertex' | 'edge'; id: GremlinID }): void {
  emit('select', payload)
}
</script>

<template>
  <div class="table-wrap">
    <table class="result-table">
      <thead>
        <tr>
          <th
            v-for="(col, ci) in table.columns"
            :key="col"
            :class="{ numeric: numericColumns.has(ci), nowrap: SHORT_COLUMNS.has(col) }"
          >
            {{ col }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, ri) in table.rows"
          :key="ri"
          :class="{ selected: isSelected(ri), selectable: elementAt(ri) !== null }"
          @click="onRowClick(ri, $event)"
        >
          <td
            v-for="(cell, ci) in row"
            :key="ci"
            :class="{
              numeric: numericColumns.has(ci),
              nowrap: SHORT_COLUMNS.has(table.columns[ci]),
              'id-cell': table.columns[ci] === 'id' || table.columns[ci] === 'outV' || table.columns[ci] === 'inV',
            }"
          >
            <ValueView :value="cell" compact @navigate="onNavigate" />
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

.result-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--text-sm);
}

.result-table th {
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

.result-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}

.result-table tbody tr:last-child td {
  border-bottom: 0;
}

.result-table th.numeric,
.result-table td.numeric {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.result-table th.nowrap,
.result-table td.nowrap {
  white-space: nowrap;
}

.result-table td :deep(.scalar) {
  white-space: nowrap;
}

.result-table td.id-cell {
  color: var(--fg-muted);
}

.result-table td.id-cell :deep(.scalar) {
  color: var(--fg-muted);
}

.result-table tbody tr.selectable {
  cursor: pointer;
}

.result-table tbody tr.selectable:hover {
  background: var(--bg-inset);
}

.result-table tbody tr.selected {
  background: var(--accent-soft);
}

.result-table tbody tr.selected td:first-child {
  box-shadow: inset 2px 0 0 var(--accent);
}
</style>
