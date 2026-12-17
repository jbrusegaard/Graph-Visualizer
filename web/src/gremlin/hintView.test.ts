import { afterEach, describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { gremlinHint } from './hint'

let view: EditorView | null = null

function createView(doc: string) {
  const parent = document.createElement('div')
  document.body.appendChild(parent)
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [gremlinHint()],
    }),
    parent,
  })
  return view
}

afterEach(() => {
  view?.destroy()
  view = null
  document.body.innerHTML = ''
})

describe('gremlinHint editor extension', () => {
  it('renders the return-shape widget at the end of the chain', () => {
    const editor = createView('g.V().count()')
    expect(editor.dom.querySelector('.cm-gremlin-hint')?.textContent).toBe('→ Number')
  })

  it('updates the widget when the document changes', () => {
    const editor = createView('g.V().count()')
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: 'g.V().valueMap()' },
      selection: { anchor: 15 },
    })
    expect(editor.dom.querySelector('.cm-gremlin-hint')?.textContent).toBe(
      '→ Map<String, List<Object>>',
    )
  })

  it('removes the widget for unknown chains', () => {
    const editor = createView('g.V().nope()')
    expect(editor.dom.querySelector('.cm-gremlin-hint')).toBeNull()
  })
})
