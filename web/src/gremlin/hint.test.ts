import { describe, expect, it } from 'vitest'
import { HintWidget, hintAt } from './hint'

describe('hintAt', () => {
  it('returns the inferred type at the end of a chain', () => {
    expect(hintAt('g.V().count()', 'g.V().count()'.length)).toBe('Number')
    expect(hintAt('g.V().valueMap()', 'g.V().valueMap()'.length)).toBe(
      'Map<String, List<Object>>',
    )
    expect(hintAt('g.V().out().fold()', 'g.V().out().fold()'.length)).toBe('List<Vertex>')
  })

  it('shows a hint when the cursor is inside the chain', () => {
    const doc = "g.V().hasLabel('person').out()"
    expect(hintAt(doc, doc.indexOf('person'))).toBe('Vertex')
  })

  it('uses the innermost anonymous traversal containing the cursor', () => {
    const doc = 'g.V().where(__.out().count())'
    expect(hintAt(doc, doc.indexOf('count'))).toBe('Number')
    expect(hintAt(doc, doc.length)).toBe('Vertex')
  })

  it('hides hints for unknown, incomplete, empty, and no-result chains', () => {
    expect(hintAt('g.V().nope()', 'g.V().nope()'.length)).toBeNull()
    expect(hintAt('g.V().', 'g.V().'.length)).toBeNull()
    expect(hintAt('g.V().iterate()', 'g.V().iterate()'.length)).toBeNull()
    expect(hintAt('g', 1)).toBeNull()
    expect(hintAt("__.hasLabel('person')", "__.hasLabel('person')".length)).toBeNull()
    expect(hintAt('g.withSideEffect("x", 1)', 'g.withSideEffect("x", 1)'.length)).toBeNull()
    expect(hintAt('def x = 1', 5)).toBeNull()
  })
})

describe('HintWidget', () => {
  it('renders a muted arrow and type in a non-interactive span', () => {
    const element = new HintWidget('Vertex').toDOM()

    expect(element.className).toBe('cm-gremlin-hint')
    expect(element.textContent).toBe('→ Vertex')
  })
})

describe('additional hint behavior', () => {
  it('uses nested traversal output and treats none as a filter', () => {
    const local = 'g.V().local(__.outE())'
    expect(hintAt(local, local.length)).toBe('Edge')

    const none = 'g.V().none().fold()'
    expect(hintAt(none, none.length)).toBe('List<Vertex>')
  })

  it('unfolds a map to an object entry type', () => {
    const doc = 'g.V().valueMap().unfold()'
    expect(hintAt(doc, doc.length)).toBe('Object')
  })

  it('hides hints that contain internal types anywhere in the shape', () => {
    const doc = 'g.V().where(__.fold())'
    expect(hintAt(doc, doc.indexOf('fold') + 4)).toBeNull()

    const iterate = 'g.V().iterate().count()'
    expect(hintAt(iterate, iterate.length)).toBeNull()
  })
})
