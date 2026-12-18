<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { defaultKeymap } from '@codemirror/commands'
import { StreamLanguage } from '@codemirror/language'
import { groovy } from '@codemirror/legacy-modes/mode/groovy'
import { useBrowseStore } from '../stores/browse'
import { useConnectionsStore } from '../stores/connections'
import { useQueryStore } from '../stores/query'
import { useSchemaStore } from '../stores/schema'
import { useWorkspaceStore } from '../stores/workspace'
import { gremlinAutocompletion } from '../gremlin/completion'
import { gremlinHint } from '../gremlin/hint'

const connections = useConnectionsStore()
const query = useQueryStore()
const workspace = useWorkspaceStore()
const schema = useSchemaStore()
const browse = useBrowseStore()

const editorHost = ref<HTMLDivElement | null>(null)
const historyOpen = ref(false)
const optionsOpen = ref(false)
let editor: EditorView | null = null

const errorText = computed(() => query.error || browse.error)

function closePopovers() {
  historyOpen.value = false
  optionsOpen.value = false
}

function run() {
  closePopovers()
  if (connections.status !== 'connected' || !connections.activeId || query.running) {
    return
  }
  void workspace.runQuery(connections.activeId)
}

function toggleHistory() {
  historyOpen.value = !historyOpen.value
  optionsOpen.value = false
}

function toggleOptions() {
  optionsOpen.value = !optionsOpen.value
  historyOpen.value = false
}

function pickHistory(index: number) {
  query.useHistory(index)
  historyOpen.value = false
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target as Element | null
  if (target?.closest?.('.popover-anchor')) {
    return
  }
  closePopovers()
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closePopovers()
  }
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('keydown', onDocumentKeydown)
  if (!editorHost.value) {
    return
  }
  editor = new EditorView({
    state: EditorState.create({
      doc: query.script,
      extensions: [
        StreamLanguage.define(groovy),
        gremlinAutocompletion(() => schema.schema),
        gremlinHint(),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              run()
              return true
            },
          },
          ...defaultKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            query.script = update.state.doc.toString()
          }
        }),
        EditorView.theme({
          '&': {
            minHeight: '34px',
            fontSize: '12px',
            backgroundColor: 'var(--bg-panel)',
            color: 'var(--fg)',
          },
          '.cm-scroller': {
            maxHeight: '140px',
            overflow: 'auto',
            fontFamily: 'var(--font-mono)',
          },
          '.cm-content': {
            padding: '6px 8px',
            caretColor: 'var(--focus)',
          },
          '.cm-cursor, .cm-dropCursor': {
            borderLeftColor: 'var(--focus)',
          },
          '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
            backgroundColor: 'var(--accent-soft) !important',
          },
          '.cm-tooltip': {
            backgroundColor: 'var(--bg-panel)',
            color: 'var(--fg)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
          },
          '.cm-tooltip-autocomplete': {
            fontFamily: 'var(--font-mono)',
            fontSize: '12px',
            boxShadow: '0 6px 18px rgba(0, 0, 0, 0.18)',
          },
          '.cm-tooltip-autocomplete > ul': {
            fontFamily: 'inherit',
          },
          '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
            background: 'var(--accent-soft)',
            color: 'var(--fg)',
          },
          '.cm-completionDetail': {
            color: 'var(--fg-muted)',
            fontStyle: 'normal',
            marginLeft: '8px',
          },
          '.cm-completionInfo': {
            background: 'var(--bg-panel)',
            color: 'var(--fg)',
            padding: '6px 8px',
            maxWidth: '360px',
            whiteSpace: 'pre-wrap',
          },
          '.cm-completionIcon': {
            color: 'var(--fg-muted)',
          },
        }),
      ],
    }),
    parent: editorHost.value,
  })
  editor.focus()
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  document.removeEventListener('keydown', onDocumentKeydown)
  editor?.destroy()
  editor = null
})

watch(
  () => query.script,
  (next) => {
    if (editor && editor.state.doc.toString() !== next) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: next } })
    }
  },
)
</script>

<template>
  <section class="query-bar">
    <div class="query-row">
      <div ref="editorHost" class="editor-host" aria-label="Gremlin script editor"></div>
      <div class="query-actions">
        <div class="popover-anchor">
          <button
            type="button"
            class="btn"
            :aria-expanded="historyOpen"
            @click="toggleHistory"
          >
            History ▾
          </button>
          <div v-if="historyOpen" class="popover history-popover">
            <ul v-if="query.history.length" class="history-list">
              <li v-for="(item, i) in query.history" :key="i">
                <button type="button" class="history-item mono" :title="item" @click="pickHistory(i)">
                  {{ item }}
                </button>
              </li>
            </ul>
            <p v-else class="hint">No history yet.</p>
            <button v-if="query.history.length" type="button" class="btn" @click="query.clearHistory()">
              Clear history
            </button>
          </div>
        </div>
        <div class="popover-anchor">
          <button
            type="button"
            class="btn"
            :aria-expanded="optionsOpen"
            @click="toggleOptions"
          >
            Options ▾
          </button>
          <div v-if="optionsOpen" class="popover options-popover">
            <label class="control">
              <span>Timeout (ms)</span>
              <input
                v-model.number="query.timeoutMs"
                class="input mono"
                type="number"
                min="1"
                aria-label="Timeout ms"
              />
            </label>
            <label class="control">
              <span>Max results</span>
              <input
                v-model.number="query.maxResults"
                class="input mono"
                type="number"
                min="1"
                aria-label="Max results"
              />
            </label>
          </div>
        </div>
        <button type="button" class="btn-primary" :disabled="query.running" @click="run">
          {{ query.running ? 'Running…' : 'Run' }}
        </button>
        <span class="hint run-hint">⌘/Ctrl+Enter</span>
      </div>
    </div>
    <p class="notice">
      Executes arbitrary Gremlin — mutations apply immediately. maxResults only limits what is shown,
      not what the server computes.
    </p>
    <p v-if="errorText" class="console-error mono" role="alert">{{ errorText }}</p>
  </section>
</template>

<style scoped>
.query-bar {
  position: relative;
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4) 0;
}

.query-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.editor-host {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-panel);
  overflow: hidden;
}

.query-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
}

/* Keep Run the same height and type scale as the History/Options buttons. */
.query-actions .btn-primary {
  padding: 5px 14px;
  font-size: var(--text-sm);
}

.popover-anchor {
  position: relative;
}

.popover {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-2);
  background: var(--bg-panel);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.18);
}

.history-popover {
  width: 340px;
  max-height: 280px;
  overflow-y: auto;
}

.options-popover {
  width: 220px;
}

.history-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.history-item {
  width: 100%;
  text-align: left;
  border: 1px solid transparent;
  border-radius: var(--radius);
  background: transparent;
  padding: 4px 6px;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--text-xs);
}

.history-item:hover {
  background: var(--bg-subtle);
  border-color: var(--border);
}

.control {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--text-xs);
  color: var(--fg-muted);
}

.control .input {
  width: 100%;
  padding: 4px 6px;
}

.notice {
  font-size: var(--text-xs);
  color: var(--fg-muted);
  border-left: 3px solid var(--warn);
  padding: 4px 8px;
  background: var(--bg-inset);
  border-radius: 0 var(--radius) var(--radius) 0;
}

.console-error {
  padding: var(--space-2);
  border: 1px solid var(--danger);
  border-radius: var(--radius);
  background: var(--danger-soft);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
