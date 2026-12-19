<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { GremlinID, Scalar, Value } from '../api/types'

const props = defineProps<{ value: Value; compact?: boolean }>()
const emit = defineEmits<{ (e: 'navigate', payload: { kind: 'vertex' | 'edge'; id: GremlinID }): void }>()

const PREVIEW_LINES = 3
const PREVIEW_CHARS = 120

const expanded = ref(false)

const stringValue = computed<string | null>(() => {
  if (props.value.type === 'scalar' && props.value.scalar?.kind === 'string') {
    return String(props.value.scalar.value ?? '')
  }
  return null
})

const displayText = computed(() => (stringValue.value ?? '').replace(/\r\n?/g, '\n'))

// Compact cells keep short values inline and switch to a bounded, clamped
// block once a string gets long or contains newlines.
const isBlockString = computed(() => {
  const text = displayText.value
  if (stringValue.value === null) {
    return false
  }
  return text.includes('\n') || text.length > (props.compact ? 48 : 80)
})

const preview = computed(() => previewString(displayText.value))

const showToggle = computed(() => props.compact === true && preview.value.truncated)

watch(
  () => props.value,
  () => {
    expanded.value = false
  },
)

function previewString(text: string): { text: string; truncated: boolean } {
  const lines = text.replace(/\n+$/, '').split('\n')
  const kept: string[] = []
  let used = 0
  let truncated = false
  for (let i = 0; i < lines.length; i++) {
    if (kept.length >= PREVIEW_LINES) {
      truncated = true
      break
    }
    const line = lines[i]
    const remaining = PREVIEW_CHARS - used
    if (line.length > remaining) {
      kept.push(line.slice(0, Math.max(0, remaining)))
      truncated = true
      break
    }
    kept.push(line)
    used += line.length + (i < lines.length - 1 ? 1 : 0)
  }
  let out = kept.join('\n')
  if (truncated) {
    out = out.replace(/\s+$/, '') + '…'
  }
  return { text: out, truncated }
}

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
  <span class="value" :class="{ compact }">
    <template v-if="value.type === 'scalar' && value.scalar">
      <template v-if="value.scalar.kind === 'string' && isBlockString">
        <span v-if="compact" class="string-block compact" :class="{ expanded }">
          <span
            class="string-text"
            :class="{ clamp: preview.truncated && !expanded, expanded }"
          >{{ expanded ? displayText : preview.text }}</span>
          <button
            v-if="showToggle"
            type="button"
            class="string-toggle"
            :aria-expanded="expanded"
            @click.stop="expanded = !expanded"
          >
            {{ expanded ? 'Show less' : 'Show more' }}
          </button>
        </span>
        <span v-else class="string-block detail">
          <span class="string-text">{{ displayText }}</span>
        </span>
      </template>
      <span v-else class="scalar" :class="'scalar-' + value.scalar.kind">{{ scalarText(value.scalar) }}</span>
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
  min-width: 0;
}

.chips {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  vertical-align: middle;
  align-items: flex-start;
  min-width: 0;
  max-width: 100%;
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
  overflow-wrap: anywhere;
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

/* Long / multiline string values render as a readable text block instead of
   letting raw newlines collapse into an unbounded run-on cell. */
.string-block {
  display: block;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--fg);
  max-width: 100%;
}

.string-block.compact {
  max-width: 360px;
}

.string-text {
  display: block;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  tab-size: 2;
  max-width: 100%;
}

.string-text.clamp {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}

.string-block.compact .string-text.expanded {
  max-height: 320px;
  overflow: auto;
}

.string-block.detail {
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-inset);
}

.string-toggle {
  display: inline-block;
  margin-top: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font-family: var(--font-sans);
  font-size: var(--text-xs);
  line-height: 1.4;
}

.string-toggle:hover {
  text-decoration: underline;
}

.map {
  display: inline-flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
}

.map-entry {
  display: inline-flex;
  gap: 4px;
  align-items: baseline;
  min-width: 0;
  max-width: 100%;
}

.map-colon {
  color: var(--fg-faint);
}
</style>
