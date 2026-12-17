import { describe, expect, it } from 'vitest'
import { findChainAt, methodContextAt, stringArgContextAt } from './chain'
import { displayType } from './types'

describe('findChainAt', () => {
  it('infers element and scalar types through a chain', () => {
    const doc = "g.V().hasLabel('person').out('knows').values('name')"
    const chain = findChainAt(doc, doc.length)

    expect(chain).not.toBeNull()
    expect(chain?.complete).toBe(true)
    expect(displayType(chain!.output)).toBe('Object')
  })

  it('infers collection and map return shapes', () => {
    expect(displayType(findChainAt('g.V().fold()', 'g.V().fold()'.length)!.output)).toBe('List<Vertex>')
    expect(displayType(findChainAt('g.V().valueMap()', 'g.V().valueMap()'.length)!.output)).toBe(
      'Map<String, List<Object>>',
    )
    expect(displayType(findChainAt('g.V().count()', 'g.V().count()'.length)!.output)).toBe('Number')
    expect(displayType(findChainAt('g.V().toList()', 'g.V().toList()'.length)!.output)).toBe('List<Vertex>')
    expect(displayType(findChainAt('g.V().toSet()', 'g.V().toSet()'.length)!.output)).toBe('Set<Vertex>')
    expect(displayType(findChainAt('g.V().next()', 'g.V().next()'.length)!.output)).toBe('Vertex')
  })

  it('passes modulators through and handles element navigation', () => {
    expect(
      displayType(findChainAt("g.V().as('a').out('knows').limit(5)", "g.V().as('a').out('knows').limit(5)".length)!.output),
    ).toBe('Vertex')
    expect(displayType(findChainAt('g.V().outE().inV()', 'g.V().outE().inV()'.length)!.output)).toBe('Vertex')
    expect(displayType(findChainAt('g.E().outV()', 'g.E().outV()'.length)!.output)).toBe('Vertex')
  })

  it('poisons unknown steps and incompatible steps to Unknown', () => {
    const unknown = findChainAt('g.V().nope().count()', 'g.V().nope().count()'.length)!
    expect(unknown.output.kind).toBe('Unknown')
    expect(unknown.complete).toBe(true)

    const incompatible = findChainAt('g.V().count().out()', 'g.V().count().out()'.length)!
    expect(incompatible.output.kind).toBe('Unknown')
  })

  it('handles strings, comments, nested parentheses, and multiline chains', () => {
    const doc = `g.V()\n  .has('name', 'a.b)c')\n  // comment\n  .out()`
    const chain = findChainAt(doc, doc.length)

    expect(chain).not.toBeNull()
    expect(chain?.complete).toBe(true)
    expect(displayType(chain!.output)).toBe('Vertex')
    expect(chain!.end).toBe(doc.length)
  })

  it('chooses the innermost anonymous chain containing the cursor', () => {
    const doc = "g.V().where(__.out().has('name', 'marko'))"
    const pos = doc.indexOf('marko')
    const chain = findChainAt(doc, pos)

    expect(chain?.root).toBe('__')
    expect(displayType(chain!.output)).toBe('Vertex')
  })

  it('returns no chain for unrelated text', () => {
    expect(findChainAt('def x = 1', 3)).toBeNull()
  })

  it('marks an unfinished chain incomplete and exposes the tail input', () => {
    const doc = 'g.V().count().'
    const chain = findChainAt(doc, doc.length)

    expect(chain?.complete).toBe(false)
    expect(displayType(chain!.tailInput)).toBe('Number')
  })
})

describe('methodContextAt', () => {
  it('returns the input type after a trailing dot', () => {
    const doc = 'g.V().'
    const ctx = methodContextAt(doc, doc.length)

    expect(ctx?.input.kind).toBe('Vertex')
    expect(ctx?.from).toBe(doc.length)
    expect(ctx?.to).toBe(doc.length)
  })

  it('returns the input type and word range while typing a step name', () => {
    const doc = 'g.V().hasL'
    const ctx = methodContextAt(doc, doc.length)

    expect(ctx?.input.kind).toBe('Vertex')
    expect(ctx?.from).toBe(doc.indexOf('hasL'))
    expect(ctx?.to).toBe(doc.length)
    expect(ctx?.wordEnd).toBe(doc.length)
    expect(ctx?.prefix).toBe('hasL')
  })

  it('uses the source input after g and the anonymous input after __', () => {
    expect(methodContextAt('g.', 2)?.input.kind).toBe('Source')
    expect(methodContextAt('__.out().has', 11)?.input.kind).toBe('Vertex')
  })

  it('does not treat enum roots or unrelated property access as step completion', () => {
    expect(methodContextAt('P.eq', 4)).toBeNull()
    expect(methodContextAt("g.V().has('x', foo.bar", 20)).toBeNull()
  })
})

describe('stringArgContextAt', () => {
  it('finds a label argument and its prefix', () => {
    const doc = "g.V().hasLabel('per"
    const ctx = stringArgContextAt(doc, doc.length)

    expect(ctx?.step.name).toBe('hasLabel')
    expect(ctx?.argIndex).toBe(0)
    expect(ctx?.input.kind).toBe('Vertex')
    expect(ctx?.prefix).toBe('per')
    expect(ctx?.prefixStart).toBe(doc.indexOf("'") + 1)
  })

  it('finds the second string argument', () => {
    const doc = "g.V().has('name', 'marko')"
    const pos = doc.indexOf('marko') + 2
    const ctx = stringArgContextAt(doc, pos)

    expect(ctx?.step.name).toBe('has')
    expect(ctx?.argIndex).toBe(1)
    expect(ctx?.prefix).toBe('ma')
  })

  it('returns null for strings outside chain steps', () => {
    expect(stringArgContextAt('foo.bar("x")', 10)).toBeNull()
  })
})

describe('additional inference', () => {
  it('infers mutation chains with traversal addV/addE/inject', () => {
    const doc = "g.addV('person').as('a').addV('person').as('b').addE('knows').from('a').to('b')"
    expect(findChainAt(doc, doc.length)!.output.kind).toBe('Edge')

    const addV = "g.V().limit(1).addV('x')"
    expect(displayType(findChainAt(addV, addV.length)!.output)).toBe('Vertex')

    const inject = 'g.V().inject(2)'
    expect(displayType(findChainAt(inject, inject.length)!.output)).toBe('Object')
  })

  it('keeps collection results through next()', () => {
    const fold = 'g.V().fold().next()'
    expect(displayType(findChainAt(fold, fold.length)!.output)).toBe('List<Vertex>')

    const map = 'g.V().valueMap().next()'
    expect(displayType(findChainAt(map, map.length)!.output)).toBe('Map<String, List<Object>>')
  })

  it('uses nested traversal output for branch and map steps', () => {
    const local = 'g.V().local(__.outE())'
    expect(displayType(findChainAt(local, local.length)!.output)).toBe('Edge')

    const repeat = 'g.V().repeat(__.outE()).times(1)'
    expect(displayType(findChainAt(repeat, repeat.length)!.output)).toBe('Edge')

    const optional = 'g.V().optional(__.out())'
    expect(displayType(findChainAt(optional, optional.length)!.output)).toBe('Vertex')

    const union = 'g.V().union(__.outE(), __.inV())'
    expect(displayType(findChainAt(union, union.length)!.output)).toBe('Unknown')

    const map = 'g.V().map(__.out())'
    expect(displayType(findChainAt(map, map.length)!.output)).toBe('Vertex')

    const values = "g.V().local(__.values('name'))"
    expect(displayType(findChainAt(values, values.length)!.output)).toBe('Object')
  })

  it('unfolds a map to an object entry type', () => {
    const doc = 'g.V().valueMap().unfold()'
    expect(displayType(findChainAt(doc, doc.length)!.output)).toBe('Object')
  })

  it('treats none as a filter and iterate as a terminal', () => {
    const none = 'g.V().none().fold()'
    expect(displayType(findChainAt(none, none.length)!.output)).toBe('List<Vertex>')

    const noneOut = 'g.V().none().out()'
    expect(displayType(findChainAt(noneOut, noneOut.length)!.output)).toBe('Vertex')

    const iterate = 'g.V().iterate().count()'
    expect(findChainAt(iterate, iterate.length)!.output.kind).toBe('Unknown')
  })
})

describe('overload-aware inference', () => {
  it('resolves single-label select and multi-label select', () => {
    const single = "g.V().as('a').select('a')"
    expect(displayType(findChainAt(single, single.length)!.output)).toBe('Vertex')

    const multiple = "g.V().as('a').select('a', 'b')"
    expect(displayType(findChainAt(multiple, multiple.length)!.output)).toBe('Map<String, Object>')
  })

  it('keeps the input for side-effect overloads of group, groupCount, profile and tree', () => {
    for (const doc of [
      "g.V().group('m')",
      "g.V().groupCount('m')",
      "g.V().profile('m')",
      "g.V().tree('m')",
    ]) {
      expect(displayType(findChainAt(doc, doc.length)!.output)).toBe('Vertex')
    }
  })

  it('uses map results for the no-argument group forms', () => {
    const group = 'g.V().group()'
    expect(displayType(findChainAt(group, group.length)!.output)).toBe('Map<Object, Object>')
    const groupCount = 'g.V().groupCount()'
    expect(displayType(findChainAt(groupCount, groupCount.length)!.output)).toBe(
      'Map<Object, Number>',
    )
  })
})
