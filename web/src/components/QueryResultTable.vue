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
  <table class="result-table">
    <thead>
      <tr>
        <th v-for="col in table.columns" :key="col">{{ col }}</th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="(row, ri) in table.rows"
        :key="ri"
        :class="{ selected: isSelected(ri), selectable: elementAt(ri) !== null }"
        @click="onRowClick(ri, $event)"
      >
        <td v-for="(cell, ci) in row" :key="ci">
          <ValueView :value="cell" compact @navigate="onNavigate" />
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.result-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.result-table th {
  position: sticky;
  top: 0;
  text-align: left;
  padding: 5px 8px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border);
  font-size: var(--text-xs);
  color: var(--fg-muted);
  white-space: nowrap;
}

.result-table td {
  padding: 5px 8px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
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
</style>
