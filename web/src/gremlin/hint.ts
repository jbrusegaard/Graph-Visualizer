import { StateField } from '@codemirror/state'
import type { EditorState, Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { findChainAt } from './chain'
import { containsInternalType, displayType } from './types'

interface HintInfo {
  text: string
  end: number
}

function hintInfoAt(doc: string, pos: number): HintInfo | null {
  const chain = findChainAt(doc, pos)
  if (!chain || !chain.complete) {
    return null
  }
  const type = chain.output
  if (containsInternalType(type)) {
    return null
  }
  return { text: displayType(type), end: chain.end }
}

export function hintAt(doc: string, pos: number): string | null {
  return hintInfoAt(doc, pos)?.text ?? null
}

export class HintWidget extends WidgetType {
  constructor(readonly text: string) {
    super()
  }

  eq(other: HintWidget): boolean {
    return other.text === this.text
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-gremlin-hint'
    span.textContent = `→ ${this.text}`
    span.setAttribute('aria-hidden', 'true')
    return span
  }

  ignoreEvent(): boolean {
    return true
  }
}

function buildHint(state: EditorState): DecorationSet {
  const info = hintInfoAt(state.doc.toString(), state.selection.main.head)
  if (!info) {
    return Decoration.none
  }
  return Decoration.set([
    Decoration.widget({ widget: new HintWidget(info.text), side: 1 }).range(info.end),
  ])
}

const hintField = StateField.define<DecorationSet>({
  create(state) {
    return buildHint(state)
  },
  update(decorations, transaction) {
    if (!transaction.docChanged && !transaction.selection) {
      return decorations
    }
    return buildHint(transaction.state)
  },
  provide: (field) => EditorView.decorations.from(field),
})

const hintTheme = EditorView.baseTheme({
  '.cm-gremlin-hint': {
    color: 'var(--fg-faint)',
    fontSize: '0.92em',
    fontStyle: 'italic',
    marginLeft: '6px',
    pointerEvents: 'none',
    userSelect: 'none',
    whiteSpace: 'nowrap',
  },
})

export function gremlinHint(): Extension {
  return [hintField, hintTheme]
}
