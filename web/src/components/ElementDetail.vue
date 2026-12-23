<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import ValueView from './ValueView.vue'
import { displayName } from '../display'
import { idKey } from '../id'
import {
  buildPropertyUpdate,
  draftFromScalar,
  propertyTypeGuides,
  suggestionLabel,
  suggestionValue,
  type EditableType,
  type PropertyDraftValue,
  type SuggestionAction,
} from '../propertyEdit'
import type {
  EdgeWithNeighbor,
  ElementDetail,
  GremlinID,
  PropertyCardinality,
  PropertyUpdateRequest,
  Value,
} from '../api/types'

const props = defineProps<{
  detail: ElementDetail | null
  loading: boolean
  saving?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  (e: 'navigate', payload: { kind: 'vertex' | 'edge'; id: GremlinID }): void
  (e: 'update-property', payload: PropertyUpdateRequest): void
}>()

const vertex = computed(() => (props.detail?.kind === 'vertex' ? (props.detail.vertex ?? null) : null))
const edge = computed(() => (props.detail?.kind === 'edge' ? (props.detail.edge ?? null) : null))

const typeOptions: { value: EditableType; label: string }[] = [
  { value: 'string', label: 'String' },
  { value: 'integer', label: 'Integer' },
  { value: 'decimal', label: 'Decimal' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'date', label: 'Date' },
  { value: 'uuid', label: 'UUID' },
]

const editingKey = ref<string | null>(null)
const editingCardinality = ref<PropertyCardinality>('single')
const editingValues = ref<PropertyDraftValue[]>([])
const localError = ref<string | null>(null)
const editorForm = ref<HTMLFormElement | null>(null)
const editError = computed(() => localError.value || props.error || null)
const editingRows = computed(() =>
  editingValues.value.map((draft, index) => ({
    draft,
    index,
    guide: propertyTypeGuides[draft.type],
  })),
)

function setEditorForm(el: unknown) {
  editorForm.value = el instanceof HTMLFormElement ? el : null
}

function editableDrafts(vals: Value[]): PropertyDraftValue[] | null {
  const drafts: PropertyDraftValue[] = []
  for (const value of vals) {
    if (value.type !== 'scalar' || !value.scalar) {
      return null
    }
    const draft = draftFromScalar(value.scalar)
    if (!draft) {
      return null
    }
    drafts.push(draft)
  }
  return drafts.length ? drafts : null
}

function canEdit(vals: Value[]): boolean {
  return editableDrafts(vals) !== null
}

function editorLabel(key: string, index: number, part: 'type' | 'value'): string {
  return editingValues.value.length > 1 ? `${key} ${part} ${index + 1}` : `${key} ${part}`
}

function startEdit(key: string, vals: Value[]) {
  if (props.saving) {
    return
  }
  const drafts = editableDrafts(vals)
  if (!drafts) {
    return
  }
  editingKey.value = key
  editingValues.value = drafts
  editingCardinality.value = props.detail?.kind === 'edge' || drafts.length === 1 ? 'single' : 'set'
  localError.value = null
  void nextTick(() => {
    editorForm.value?.querySelector<HTMLElement>('.edit-input')?.focus()
  })
}

function cancelEdit() {
  editingKey.value = null
  editingValues.value = []
  editingCardinality.value = 'single'
  localError.value = null
}

function submitEdit() {
  if (props.saving) {
    return
  }
  const detail = props.detail
  if (!detail || !editingKey.value) {
    return
  }
  const id =
    detail.kind === 'vertex' ? detail.vertex?.vertex.id : detail.edge?.edge.id
  if (!id) {
    return
  }
  const cardinality =
    detail.kind === 'edge' || editingValues.value.length === 1
      ? 'single'
      : editingCardinality.value
  const result = buildPropertyUpdate(
    detail.kind,
    id,
    editingKey.value,
    cardinality,
    editingValues.value,
  )
  if ('error' in result) {
    localError.value = result.error
    return
  }
  localError.value = null
  emit('update-property', result.request)
}

function onTypeChange(draft: PropertyDraftValue) {
  if (draft.type === 'boolean' && draft.value !== 'true' && draft.value !== 'false') {
    draft.value = 'true'
  }
}

function applySuggestion(draft: PropertyDraftValue, action: SuggestionAction) {
  draft.value = suggestionValue(action)
}

watch(
  () => props.detail,
  () => cancelEdit(),
)

function groupEdges(edges: EdgeWithNeighbor[]): { label: string; edges: EdgeWithNeighbor[] }[] {
  const groups = new Map<string, EdgeWithNeighbor[]>()
  for (const e of edges) {
    const list = groups.get(e.edge.label) ?? []
    list.push(e)
    groups.set(e.edge.label, list)
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, list]) => ({ label, edges: list }))
}
</script>

<template>
  <aside class="detail">
    <p v-if="loading" class="hint">Loading…</p>
    <p v-else-if="!detail" class="hint empty">
      Select an element to see its properties and relationships.
    </p>
    <template v-else-if="vertex">
      <div class="detail-eyebrow">Selected vertex <span class="sep">/</span> {{ vertex.vertex.label }}</div>
      <header class="detail-head">
        <h2 class="detail-name">{{ displayName(vertex.vertex.props, vertex.vertex.id) }}</h2>
        <span class="detail-type">{{ vertex.vertex.label }}</span>
      </header>
      <p class="detail-note">
        vertex id <span class="detail-id mono">{{ vertex.vertex.id.value }}</span>
        <span class="note-dot">·</span>in {{ vertex.inEdges.length }}
        <span class="note-dot">·</span>out {{ vertex.outEdges.length }}
      </p>

      <section class="detail-section">
        <div class="section-head">
          <span>Properties</span>
          <span class="count">{{ Object.keys(vertex.vertex.props).length }}</span>
        </div>
        <p v-if="!Object.keys(vertex.vertex.props).length" class="hint">No properties</p>
        <dl v-else class="props">
          <div
            v-for="(vals, key) in vertex.vertex.props"
            :key="key"
            class="prop-row"
            :class="{ 'prop-row-editing': editingKey === key }"
          >
            <dt class="mono">{{ key }}</dt>
            <dd>
              <template v-if="editingKey !== key">
                <span v-for="(v, i) in vals" :key="i" class="prop-value">
                  <ValueView :value="v" @navigate="(p) => emit('navigate', p)" />
                </span>
                <button
                  v-if="canEdit(vals)"
                  type="button"
                  class="prop-edit"
                  :aria-label="`Edit ${key}`"
                  :disabled="saving"
                  @click="startEdit(key, vals)"
                >
                  Edit
                </button>
              </template>
              <form v-else :ref="setEditorForm" class="prop-editor inline-editor" @submit.prevent="submitEdit">
                <div
                  v-if="editingValues.length > 1"
                  class="cardinality"
                  role="radiogroup"
                  :aria-label="`${key} cardinality`"
                >
                  <label class="cardinality-option">
                    <input v-model="editingCardinality" type="radio" value="set" :disabled="saving" />
                    Set
                  </label>
                  <label class="cardinality-option">
                    <input v-model="editingCardinality" type="radio" value="list" :disabled="saving" />
                    List
                  </label>
                </div>
                <div v-for="row in editingRows" :key="row.index" class="editor-value">
                  <div class="edit-line">
                    <select
                      v-if="row.draft.type === 'boolean'"
                      v-model="row.draft.value"
                      class="edit-input edit-select mono"
                      :aria-label="editorLabel(key, row.index, 'value')"
                      :disabled="saving"
                    >
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </select>
                    <textarea
                      v-else-if="row.draft.type === 'string'"
                      v-model="row.draft.value"
                      class="edit-input edit-textarea mono"
                      rows="1"
                      :placeholder="row.guide.placeholder"
                      :aria-label="editorLabel(key, row.index, 'value')"
                      :disabled="saving"
                    />
                    <input
                      v-else
                      v-model="row.draft.value"
                      type="text"
                      class="edit-input mono"
                      :placeholder="row.guide.placeholder"
                      :aria-label="editorLabel(key, row.index, 'value')"
                      :disabled="saving"
                    />
                    <span class="type-tag">
                      <select
                        v-model="row.draft.type"
                        class="type-tag-select mono"
                        :aria-label="editorLabel(key, row.index, 'type')"
                        :disabled="saving"
                        @change="onTypeChange(row.draft)"
                      >
                        <option v-for="opt in typeOptions" :key="opt.value" :value="opt.value">
                          {{ opt.label }}
                        </option>
                      </select>
                      <svg class="type-tag-chevron" viewBox="0 0 8 5" aria-hidden="true">
                        <path d="M1 1l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.2" />
                      </svg>
                    </span>
                  </div>
                  <div v-if="row.guide.hint || row.guide.actions?.length" class="edit-guide">
                    <p v-if="row.guide.hint" class="edit-hint">
                      {{ row.guide.hint }}<template v-if="row.guide.example">, e.g. <code class="edit-example">{{ row.guide.example }}</code></template>
                    </p>
                    <div v-if="row.guide.actions?.length" class="edit-suggestions">
                      <button
                        v-for="action in row.guide.actions"
                        :key="action"
                        type="button"
                        class="suggestion-chip"
                        :disabled="saving"
                        @click="applySuggestion(row.draft, action)"
                      >
                        {{ suggestionLabel(action) }}
                      </button>
                    </div>
                  </div>
                </div>
                <p v-if="editError" class="edit-error" role="alert">{{ editError }}</p>
                <div class="inline-actions">
                  <button type="button" class="cancel-link" :disabled="saving" @click="cancelEdit">
                    Cancel
                  </button>
                  <button type="submit" class="save-pill" :disabled="saving">
                    {{ saving ? 'Saving…' : 'Save' }}
                  </button>
                </div>
              </form>
            </dd>
          </div>
        </dl>
      </section>

      <section class="detail-section">
        <div class="section-head">
          <span>Outgoing edges</span>
          <span class="count">{{ vertex.outEdges.length }}</span>
        </div>
        <p v-if="!vertex.outEdges.length" class="hint">None</p>
        <div v-for="group in groupEdges(vertex.outEdges)" :key="'out-' + group.label" class="edge-group">
          <div class="edge-group-label mono">{{ group.label }}</div>
          <ul class="edge-list">
            <li v-for="e in group.edges" :key="idKey(e.edge.id)">
              <button
                type="button"
                class="edge-row mono"
                title="Open edge"
                @click="emit('navigate', { kind: 'edge', id: e.edge.id })"
              >
                →
              </button>
              <button
                type="button"
                class="chip chip-vertex mono"
                @click="emit('navigate', { kind: 'vertex', id: e.other.id })"
              >
                {{ displayName(e.other.props, e.other.id) }}
              </button>
            </li>
          </ul>
        </div>
      </section>

      <section class="detail-section">
        <div class="section-head">
          <span>Incoming edges</span>
          <span class="count">{{ vertex.inEdges.length }}</span>
        </div>
        <p v-if="!vertex.inEdges.length" class="hint">None</p>
        <div v-for="group in groupEdges(vertex.inEdges)" :key="'in-' + group.label" class="edge-group">
          <div class="edge-group-label mono">{{ group.label }}</div>
          <ul class="edge-list">
            <li v-for="e in group.edges" :key="idKey(e.edge.id)">
              <button
                type="button"
                class="edge-row mono"
                title="Open edge"
                @click="emit('navigate', { kind: 'edge', id: e.edge.id })"
              >
                ←
              </button>
              <button
                type="button"
                class="chip chip-vertex mono"
                @click="emit('navigate', { kind: 'vertex', id: e.other.id })"
              >
                {{ displayName(e.other.props, e.other.id) }}
              </button>
            </li>
          </ul>
        </div>
      </section>
    </template>
    <template v-else-if="edge">
      <div class="detail-eyebrow">Selected edge <span class="sep">/</span> {{ edge.edge.label }}</div>
      <header class="detail-head">
        <h2 class="detail-name">{{ edge.edge.label }}</h2>
        <span class="detail-type">edge</span>
      </header>
      <p class="detail-note">
        edge id <span class="detail-id mono">{{ edge.edge.id.value }}</span>
      </p>
      <section class="detail-section">
        <div class="section-head">
          <span>Properties</span>
          <span class="count">{{ Object.keys(edge.edge.props || {}).length }}</span>
        </div>
        <p v-if="!edge.edge.props || !Object.keys(edge.edge.props).length" class="hint">No properties</p>
        <dl v-else class="props">
          <div
            v-for="(vals, key) in edge.edge.props"
            :key="key"
            class="prop-row"
            :class="{ 'prop-row-editing': editingKey === key }"
          >
            <dt class="mono">{{ key }}</dt>
            <dd>
              <template v-if="editingKey !== key">
                <span v-for="(v, i) in vals" :key="i" class="prop-value">
                  <ValueView :value="v" @navigate="(p) => emit('navigate', p)" />
                </span>
                <button
                  v-if="canEdit(vals)"
                  type="button"
                  class="prop-edit"
                  :aria-label="`Edit ${key}`"
                  :disabled="saving"
                  @click="startEdit(key, vals)"
                >
                  Edit
                </button>
              </template>
              <form v-else :ref="setEditorForm" class="prop-editor inline-editor" @submit.prevent="submitEdit">
                <div v-for="row in editingRows" :key="row.index" class="editor-value">
                  <div class="edit-line">
                    <select
                      v-if="row.draft.type === 'boolean'"
                      v-model="row.draft.value"
                      class="edit-input edit-select mono"
                      :aria-label="editorLabel(key, row.index, 'value')"
                      :disabled="saving"
                    >
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </select>
                    <textarea
                      v-else-if="row.draft.type === 'string'"
                      v-model="row.draft.value"
                      class="edit-input edit-textarea mono"
                      rows="1"
                      :placeholder="row.guide.placeholder"
                      :aria-label="editorLabel(key, row.index, 'value')"
                      :disabled="saving"
                    />
                    <input
                      v-else
                      v-model="row.draft.value"
                      type="text"
                      class="edit-input mono"
                      :placeholder="row.guide.placeholder"
                      :aria-label="editorLabel(key, row.index, 'value')"
                      :disabled="saving"
                    />
                    <span class="type-tag">
                      <select
                        v-model="row.draft.type"
                        class="type-tag-select mono"
                        :aria-label="editorLabel(key, row.index, 'type')"
                        :disabled="saving"
                        @change="onTypeChange(row.draft)"
                      >
                        <option v-for="opt in typeOptions" :key="opt.value" :value="opt.value">
                          {{ opt.label }}
                        </option>
                      </select>
                      <svg class="type-tag-chevron" viewBox="0 0 8 5" aria-hidden="true">
                        <path d="M1 1l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.2" />
                      </svg>
                    </span>
                  </div>
                  <div v-if="row.guide.hint || row.guide.actions?.length" class="edit-guide">
                    <p v-if="row.guide.hint" class="edit-hint">
                      {{ row.guide.hint }}<template v-if="row.guide.example">, e.g. <code class="edit-example">{{ row.guide.example }}</code></template>
                    </p>
                    <div v-if="row.guide.actions?.length" class="edit-suggestions">
                      <button
                        v-for="action in row.guide.actions"
                        :key="action"
                        type="button"
                        class="suggestion-chip"
                        :disabled="saving"
                        @click="applySuggestion(row.draft, action)"
                      >
                        {{ suggestionLabel(action) }}
                      </button>
                    </div>
                  </div>
                </div>
                <p v-if="editError" class="edit-error" role="alert">{{ editError }}</p>
                <div class="inline-actions">
                  <button type="button" class="cancel-link" :disabled="saving" @click="cancelEdit">
                    Cancel
                  </button>
                  <button type="submit" class="save-pill" :disabled="saving">
                    {{ saving ? 'Saving…' : 'Save' }}
                  </button>
                </div>
              </form>
            </dd>
          </div>
        </dl>
      </section>
      <section class="detail-section">
        <div class="section-head">
          <span>Endpoints</span>
          <span class="count">2</span>
        </div>
        <dl class="props">
          <div class="prop-row">
            <dt class="mono">out</dt>
            <dd>
              <button
                type="button"
                class="chip chip-vertex mono"
                @click="emit('navigate', { kind: 'vertex', id: edge.outV.id })"
              >
                {{ displayName(edge.outV.props, edge.outV.id) }}
              </button>
            </dd>
          </div>
          <div class="prop-row">
            <dt class="mono">in</dt>
            <dd>
              <button
                type="button"
                class="chip chip-vertex mono"
                @click="emit('navigate', { kind: 'vertex', id: edge.inV.id })"
              >
                {{ displayName(edge.inV.props, edge.inV.id) }}
              </button>
            </dd>
          </div>
        </dl>
      </section>
    </template>
    <p v-if="detail && !loading" class="detail-safety">
      <b>Changes apply immediately.</b> Property edits cannot be undone.
    </p>
  </aside>
</template>

<style scoped>
.detail {
  width: var(--detail-w);
  flex: none;
  border-left: 1px solid var(--border);
  background: var(--inspector-bg);
  padding: 14px 18px 12px;
  overflow-y: auto;
}

.detail .hint {
  font-family: var(--font-serif);
  font-size: 13px;
  font-style: italic;
  line-height: 1.5;
}

.detail .empty {
  padding: 6px 0;
}

.detail-eyebrow {
  color: var(--fg-muted);
  font: 600 8.5px/1.4 var(--font-mono);
  letter-spacing: 0.13em;
  text-transform: uppercase;
}

.detail-eyebrow .sep {
  margin: 0 4px;
  color: var(--border-strong);
}

.detail-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 7px 10px;
  margin-top: 4px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--border);
}

.detail-name {
  margin: 0;
  color: var(--fg);
  font: 600 28px/1.08 var(--font-serif);
  letter-spacing: -0.035em;
  overflow-wrap: anywhere;
}

.detail-type {
  display: inline-block;
  padding: 3px 7px 2px;
  border: 1px solid var(--accent);
  border-radius: 10px;
  color: var(--accent);
  font: 600 8px/1.2 var(--font-mono);
  letter-spacing: 0.09em;
  text-transform: uppercase;
  white-space: nowrap;
}

.detail-note {
  margin: 5px 0 0;
  color: var(--fg-muted);
  font: 500 10px/1.5 var(--font-mono);
}

.detail-note .note-dot {
  margin: 0 6px;
  color: var(--border-strong);
}

.detail-id {
  color: var(--fg-muted);
}

.detail-section {
  margin-top: 15px;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 3px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border);
  color: var(--fg-muted);
  font: 600 8.5px/1.2 var(--font-mono);
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.section-head .count {
  color: var(--fg-faint);
  letter-spacing: 0.04em;
}

.detail-section > .hint {
  margin-top: 6px;
  font-family: var(--font-sans);
  font-size: 11px;
  font-style: normal;
}

.props {
  margin: 0;
}

.prop-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 8px;
  align-items: baseline;
  padding: 5px 0;
  border-bottom: 1px solid var(--border);
}

.prop-row:last-child {
  border-bottom: 0;
}

.props dt {
  color: var(--fg-muted);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.props dd {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: flex-start;
  min-width: 0;
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
}

.props dd :deep(.prop-value) {
  min-width: 0;
  max-width: 100%;
}

.props dd :deep(.string-block.detail) {
  width: 100%;
}

.prop-row-editing {
  align-items: start;
}

.prop-edit {
  flex: none;
  padding: 1px 2px;
  border: 0;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font: 600 9px/1.5 var(--font-sans);
}

.prop-edit:hover {
  color: var(--rust);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.prop-edit:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  text-decoration: none;
}

.prop-edit:focus-visible,
.cancel-link:focus-visible,
.save-pill:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}

.prop-editor {
  width: 100%;
  min-width: 0;
  font-weight: 400;
}

.inline-editor {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cardinality {
  display: flex;
  gap: 10px;
  color: var(--fg-muted);
  font: 600 9px/1.4 var(--font-mono);
}

.cardinality-option {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.editor-value {
  min-width: 0;
}

.edit-guide {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 3px 8px;
  margin-top: 4px;
}

.edit-hint {
  margin: 0;
  color: var(--fg-muted);
  font: 500 9.5px/1.45 var(--font-sans);
  overflow-wrap: anywhere;
}

.edit-example {
  color: var(--fg);
  font: 500 9px/1.45 var(--font-mono);
  white-space: nowrap;
}

.edit-suggestions {
  display: inline-flex;
  flex: none;
  gap: 4px;
}

.suggestion-chip {
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--accent);
  font: 600 9px/1.5 var(--font-sans);
  cursor: pointer;
  white-space: nowrap;
}

.suggestion-chip:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.suggestion-chip:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}

.suggestion-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.edit-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 2px 0 3px;
  border-bottom: 1px solid var(--border-strong);
  transition: border-color 150ms ease;
}

.edit-line:focus-within {
  border-bottom-color: var(--accent);
}

.edit-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  padding: 4px 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--fg);
  font: 600 12px/1.4 var(--font-mono);
  caret-color: var(--accent);
}

.edit-textarea {
  min-height: 20px;
  max-height: 140px;
  resize: none;
  field-sizing: content;
  overflow-x: hidden;
  overflow-y: auto;
  font-family: var(--font-mono);
}

.edit-select {
  cursor: pointer;
}

.type-tag {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: none;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-subtle);
  color: var(--fg-muted);
  transition: border-color 150ms ease, box-shadow 150ms ease;
}

.type-tag:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}

.type-tag-select {
  width: 68px;
  padding: 2px 21px 2px 7px;
  border: 0;
  outline: none;
  appearance: none;
  -webkit-appearance: none;
  background: transparent;
  color: var(--fg-muted);
  font: 600 9px/1.3 var(--font-mono);
  cursor: pointer;
}

.type-tag-chevron {
  position: absolute;
  right: 7px;
  width: 7px;
  height: 7px;
  color: var(--fg-muted);
  pointer-events: none;
}

.edit-input:disabled,
.type-tag-select:disabled,
.cancel-link:disabled,
.save-pill:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.inline-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
}

.cancel-link {
  padding: 2px 3px;
  border: 0;
  background: transparent;
  color: var(--fg-muted);
  font: 600 10px/1.4 var(--font-sans);
  cursor: pointer;
}

.cancel-link:hover:not(:disabled) {
  color: var(--fg);
}

.save-pill {
  padding: 3px 9px;
  border: 1px solid var(--accent);
  border-radius: 3px;
  background: var(--accent);
  color: var(--accent-fg);
  font: 700 10px/1.4 var(--font-sans);
  cursor: pointer;
}

.save-pill:hover:not(:disabled) {
  filter: brightness(1.05);
}

.edit-error {
  margin: 0;
  color: var(--warn);
  font-size: 10px;
  line-height: 1.4;
}

.edge-group {
  margin-top: 6px;
}

.edge-group-label {
  margin-bottom: 4px;
  color: var(--rust);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
}

.edge-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 3px;
}

.edge-list li {
  display: flex;
  align-items: center;
  gap: 6px;
}

.edge-row {
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  flex: none;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: var(--fg-faint);
  cursor: pointer;
  font-size: 10px;
  line-height: 1;
}

.edge-row:hover {
  border-color: var(--rust);
  background: var(--rust-soft);
  color: var(--rust);
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px 1px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-panel);
  color: var(--fg);
  cursor: pointer;
  font-size: 10px;
  line-height: 1.5;
  text-align: left;
}

.chip:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.chip-vertex {
  border-left: 2px solid var(--accent);
}

.detail-safety {
  margin-top: 14px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  color: var(--fg-faint);
  font-size: 10px;
  line-height: 1.5;
}

.detail-safety b {
  color: var(--fg-muted);
  font-weight: 600;
}
</style>
