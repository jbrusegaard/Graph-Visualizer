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

const columns = computed(() => {
  const keys = new Set<string>()
  for (const el of props.elements) {
    for (const key of Object.keys(el.props || {})) {
      keys.add(key)
    }
  }
  return Array.from(keys).sort()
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
          <th v-for="col in columns" :key="col">{{ col }}</th>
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
          <td>
            <template v-if="kind === 'edge'">
              <span class="mono edge-label">{{ el.label }}</span>
              <span class="mono edge-endpoints">{{ el.outV?.value }} → {{ el.inV?.value }}</span>
            </template>
            <template v-else>{{ el.label }}</template>
          </td>
          <td v-for="col in columns" :key="col">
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
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-panel);
}

.element-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);
}

.element-table th {
  position: sticky;
  top: 0;
  text-align: left;
  padding: 6px 10px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border);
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

.element-table tbody tr {
  cursor: pointer;
}

.element-table tbody tr:hover {
  background: var(--bg-inset);
}

.element-table tbody tr.selected {
  background: var(--accent-soft);
}

.element-table tbody tr:last-child td {
  border-bottom: 0;
}

.cell-values {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: baseline;
}

.id-cell {
  white-space: nowrap;
}

.edge-endpoints {
  margin-left: var(--space-2);
  color: var(--fg-muted);
  font-size: var(--text-xs);
}
</style>
