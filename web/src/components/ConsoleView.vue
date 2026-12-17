<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { defaultKeymap } from '@codemirror/commands'
import { StreamLanguage } from '@codemirror/language'
import { groovy } from '@codemirror/legacy-modes/mode/groovy'
import { useConnectionsStore } from '../stores/connections'
import { useConsoleStore } from '../stores/console'
import { useSchemaStore } from '../stores/schema'
import { gremlinAutocompletion } from '../gremlin/completion'
import { gremlinHint } from '../gremlin/hint'
import { flattenResults } from '../consoleResult'
import { idKey } from '../id'
import ValueView from './ValueView.vue'
import GraphCanvas from './GraphCanvas.vue'
import type { Edge, Vertex } from '../api/types'

const connections = useConnectionsStore()
const store = useConsoleStore()
const schema = useSchemaStore()

const editorHost = ref<HTMLDivElement | null>(null)
const resultView = ref<'table' | 'graph' | 'raw'>('table')
let editor: EditorView | null = null

function run() {
  if (!connections.activeId || store.running) {
    return
  }
  void store.run(connections.activeId)
}

onMounted(() => {
  if (!editorHost.value) {
    return
  }
  editor = new EditorView({
    state: EditorState.create({
      doc: store.script,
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
            store.script = update.state.doc.toString()
          }
        }),
        EditorView.theme({
          '&': { height: '110px', fontSize: '12px' },
          '.cm-scroller': { fontFamily: 'var(--font-mono)' },
          '.cm-content': { padding: '8px' },
          '.cm-tooltip': {
            background: 'var(--bg-panel)',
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
})

onBeforeUnmount(() => {
  editor?.destroy()
  editor = null
})

watch(
  () => store.script,
  (next) => {
    if (editor && editor.state.doc.toString() !== next) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: next } })
    }
  },
)

const table = computed(() => flattenResults(store.result?.results ?? []))

const rawJson = computed(() => JSON.stringify(store.result?.results ?? [], null, 2))

const graphData = computed(() => {
  const nodes = new Map<string, Vertex>()
  const edges: Edge[] = []
  const edgeKeys = new Set<string>()
  const results = store.result?.results ?? []
  for (const r of results) {
    if (r.type === 'vertex' && r.id) {
      nodes.set(idKey(r.id), { id: r.id, label: r.label ?? '', props: r.props ?? {} })
    }
  }
  for (const r of results) {
    if (r.type === 'edge' && r.id && r.outV && r.inV) {
      const key = idKey(r.id)
      if (edgeKeys.has(key)) {
        continue
      }
      edgeKeys.add(key)
      edges.push({ id: r.id, label: r.label ?? '', outV: r.outV, inV: r.inV, props: r.props })
      if (!nodes.has(idKey(r.outV))) {
        nodes.set(idKey(r.outV), { id: r.outV, label: '', props: {} })
      }
      if (!nodes.has(idKey(r.inV))) {
        nodes.set(idKey(r.inV), { id: r.inV, label: '', props: {} })
      }
    }
  }
  return { nodes: Array.from(nodes.values()), edges }
})
</script>

<template>
  <section class="console">
    <div class="console-main">
      <div ref="editorHost" class="editor-host" aria-label="Gremlin script editor"></div>
      <div class="controls">
        <label class="control">
          <span>Timeout (ms)</span>
          <input
            v-model.number="store.timeoutMs"
            class="input mono"
            type="number"
            min="1"
            aria-label="Timeout ms"
          />
        </label>
        <label class="control">
          <span>Max results</span>
          <input
            v-model.number="store.maxResults"
            class="input mono"
            type="number"
            min="1"
            aria-label="Max results"
          />
        </label>
        <button type="button" class="btn-primary" :disabled="store.running" @click="run">
          {{ store.running ? 'Running…' : 'Run' }}
        </button>
        <span class="hint run-hint">⌘/Ctrl+Enter</span>
      </div>
      <p class="notice">
        Executes arbitrary Gremlin — mutations apply immediately. maxResults only limits what is shown,
        not what the server computes.
      </p>
      <p v-if="store.error" class="error console-error mono" role="alert">{{ store.error }}</p>
      <template v-if="store.result">
        <div class="result-head">
          <span class="result-count mono">
            {{ store.result.results.length }} result{{ store.result.results.length === 1 ? '' : 's' }}
          </span>
          <div class="result-toggle" role="group" aria-label="Result view">
            <button
              type="button"
              class="toggle"
              :class="{ active: resultView === 'table' }"
              :aria-pressed="resultView === 'table'"
              @click="resultView = 'table'"
            >
              Table
            </button>
            <button
              type="button"
              class="toggle"
              :class="{ active: resultView === 'graph' }"
              :aria-pressed="resultView === 'graph'"
              @click="resultView = 'graph'"
            >
              Graph
            </button>
            <button
              type="button"
              class="toggle"
              :class="{ active: resultView === 'raw' }"
              :aria-pressed="resultView === 'raw'"
              @click="resultView = 'raw'"
            >
              Raw JSON
            </button>
          </div>
        </div>
        <p v-if="store.result.truncated" class="truncated" role="status">
          Showing first {{ store.result.results.length }} results (maxResults). Add limit() to your query
          to limit server work.
        </p>
        <div v-if="resultView === 'table'" class="result-body">
          <table v-if="table.columns.length" class="result-table">
            <thead>
              <tr>
                <th v-for="col in table.columns" :key="col">{{ col }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, ri) in table.rows" :key="ri">
                <td v-for="(cell, ci) in row" :key="ci">
                  <ValueView :value="cell" compact />
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="hint">No results.</p>
        </div>
        <div v-else-if="resultView === 'graph'" class="result-body">
          <GraphCanvas
            v-if="graphData.nodes.length"
            :nodes="graphData.nodes"
            :edges="graphData.edges"
            :selected-key="null"
            :layout="'fcose'"
            @select="() => {}"
            @expand="() => {}"
            @collapse="() => {}"
            @update:layout="() => {}"
          />
          <p v-else class="hint">Result contains no vertices or edges to plot.</p>
        </div>
        <pre v-else class="raw mono">{{ rawJson }}</pre>
      </template>
    </div>
    <aside class="history">
      <h3>History</h3>
      <ul v-if="store.history.length" class="history-list">
        <li v-for="(item, i) in store.history" :key="i">
          <button type="button" class="history-item mono" @click="store.useHistory(i)">{{ item }}</button>
        </li>
      </ul>
      <p v-else class="hint">No history yet.</p>
      <button v-if="store.history.length" type="button" class="btn" @click="store.clearHistory()">
        Clear history
      </button>
    </aside>
  </section>
</template>

<style scoped>
.console {
  height: 100%;
  display: flex;
  min-height: 0;
}

.console-main {
  flex: 1;
  min-width: 0;
  overflow: auto;
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

/* The column scrolls; its children must keep their natural height instead of
   shrinking (the editor host collapsed to 2px once results/errors appeared). */
.console-main > * {
  flex-shrink: 0;
}

.editor-host {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-panel);
  overflow: hidden;
}

.controls {
  display: flex;
  align-items: end;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.control {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--text-xs);
  color: var(--fg-muted);
}

.control .input {
  width: 110px;
  padding: 4px 6px;
}

.run-hint {
  padding-bottom: 6px;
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

.result-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.result-count {
  color: var(--fg-muted);
  font-size: var(--text-xs);
}

.result-toggle {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}

.toggle {
  border: 0;
  background: transparent;
  padding: 3px 9px;
  font-size: var(--text-xs);
  cursor: pointer;
  color: var(--fg-muted);
}

.toggle.active {
  background: var(--accent-soft);
  color: var(--fg);
  font-weight: 600;
}

.truncated {
  font-size: var(--text-xs);
  color: var(--warn);
}

.result-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.result-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.result-table th {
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

.raw {
  margin: 0;
  padding: var(--space-3);
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: auto;
  white-space: pre;
}

.history {
  width: 260px;
  flex: none;
  border-left: 1px solid var(--border);
  background: var(--bg-panel);
  padding: var(--space-3);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.history h3 {
  font-size: var(--text-xs);
  color: var(--fg-muted);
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
</style>
