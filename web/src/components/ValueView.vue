<script setup lang="ts">
import type { GremlinID, Scalar, Value } from '../api/types'

defineProps<{ value: Value; compact?: boolean }>()
const emit = defineEmits<{ (e: 'navigate', payload: { kind: 'vertex' | 'edge'; id: GremlinID }): void }>()

function scalarText(s: Scalar): string {
  if (s.kind === 'null') {
    return 'null'
  }
  if (s.kind === 'bool') {
    return s.value ? 'true' : 'false'
  }
  return String(s.value)
}
</script>

<template>
  <span class="value">
    <template v-if="value.type === 'scalar' && value.scalar">
      <span class="scalar" :class="'scalar-' + value.scalar.kind">{{ scalarText(value.scalar) }}</span>
    </template>
    <template v-else-if="value.type === 'vertex' && value.id">
      <button
        type="button"
        class="chip chip-vertex mono"
        @click="emit('navigate', { kind: 'vertex', id: value.id })"
      >
        {{ value.label || 'vertex' }}:{{ value.id.value }}
      </button>
    </template>
    <template v-else-if="value.type === 'edge' && value.id">
      <button
        type="button"
        class="chip chip-edge mono"
        @click="emit('navigate', { kind: 'edge', id: value.id })"
      >
        {{ value.label || 'edge' }}:{{ value.id.value }}
      </button>
    </template>
    <template v-else-if="value.type === 'list' || value.type === 'set'">
      <span class="chips">
        <ValueView
          v-for="(item, i) in value.items || []"
          :key="i"
          :value="item"
          compact
          @navigate="(p) => emit('navigate', p)"
        />
      </span>
    </template>
    <template v-else-if="value.type === 'map'">
      <span class="map">
        <span v-for="(entry, i) in value.entries || []" :key="i" class="map-entry">
          <ValueView :value="entry.key" compact @navigate="(p) => emit('navigate', p)" />
          <span class="map-colon">:</span>
          <ValueView :value="entry.value" compact @navigate="(p) => emit('navigate', p)" />
        </span>
      </span>
    </template>
    <template v-else-if="value.type === 'path'">
      <span class="chips">
        <ValueView
          v-for="(item, i) in value.items || []"
          :key="i"
          :value="item"
          compact
          @navigate="(p) => emit('navigate', p)"
        />
      </span>
    </template>
    <template v-else-if="value.type === 'property' || value.type === 'vertexProperty'">
      <ValueView
        v-if="value.propValue"
        :value="value.propValue"
        compact
        @navigate="(p) => emit('navigate', p)"
      />
    </template>
    <span v-else class="scalar scalar-other">{{ value.type }}</span>
  </span>
</template>

<style scoped>
.value {
  display: inline;
}

.chips {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  vertical-align: middle;
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-inset);
  cursor: pointer;
  font-size: var(--text-xs);
  line-height: 1.5;
}

.chip:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.chip-vertex {
  border-left: 3px solid var(--accent);
}

.chip-edge {
  border-left: 3px solid var(--warn);
}

.scalar {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  word-break: break-word;
}

.scalar-string {
  color: var(--fg);
}

.scalar-null {
  color: var(--fg-faint);
  font-style: italic;
}

.scalar-bool {
  color: var(--accent);
}

.scalar-double,
.scalar-int,
.scalar-long,
.scalar-bigint {
  font-variant-numeric: tabular-nums;
}

.map {
  display: inline-flex;
  flex-direction: column;
  gap: 2px;
}

.map-entry {
  display: inline-flex;
  gap: 4px;
  align-items: baseline;
}

.map-colon {
  color: var(--fg-faint);
}
</style>
