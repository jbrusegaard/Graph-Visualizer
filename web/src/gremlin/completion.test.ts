import { describe, expect, it } from 'vitest'
import { completionEdit, completionsAt, type CompletionSchema } from './completion'

const schema: CompletionSchema = {
  vertexLabels: ['person', 'software'],
  edgeLabels: ['knows', 'created'],
  vertexPropertyKeys: ['name', 'age'],
  edgePropertyKeys: ['weight'],
}

function labels(doc: string, pos = doc.length, s = schema): string[] {
  return (completionsAt(doc, pos, s)?.options ?? []).map((option) => option.label)
}

describe('step completions', () => {
  it('offers steps for the current input type after a dot', () => {
    const result = completionsAt('g.V().', 6, schema)

    expect(result?.kind).toBe('step')
    expect(labels('g.V().')).toContain('out')
    expect(labels('g.V().')).toContain('count')
    expect(labels('g.V().')).not.toContain('outV')
  })

  it('filters by the edge input type', () => {
    expect(labels('g.E().')).toContain('outV')
    expect(labels('g.E().')).not.toContain('out')
  })

  it('ranks element-specific steps ahead of generic steps', () => {
    const result = completionsAt('g.V().', 6, schema)!
    const out = result.options.find((option) => option.label === 'out')!
    const count = result.options.find((option) => option.label === 'count')!

    expect((out.boost ?? 0) > (count.boost ?? 0)).toBe(true)
    expect(result.options[0].boost).toBeGreaterThanOrEqual(out.boost ?? 0)
  })

  it('filters step names by the typed prefix and reports the replacement range', () => {
    const doc = 'g.V().hasL'
    const result = completionsAt(doc, doc.length, schema)!

    expect(result.options.map((option) => option.label)).toEqual(['hasLabel'])
    expect(result.from).toBe(doc.indexOf('hasL'))
    expect(result.to).toBe(doc.length)
    expect(result.replaceEnd).toBe(doc.length)
  })

  it('shows signature and return type details', () => {
    const result = completionsAt('g.V().', 6, schema)!
    const out = result.options.find((option) => option.label === 'out')!

    expect(out.detail).toBe('Vertex')
    expect(out.info).toContain('out(...labels)')
    expect(out.info).toContain('outgoing edges')
  })

  it('falls back to generic traversal steps after an unknown step', () => {
    const result = completionsAt('g.V().nope().', 'g.V().nope().'.length, schema)!

    expect(result.kind).toBe('step')
    expect(result.options.map((option) => option.label)).toContain('out')
    expect(result.options.map((option) => option.label)).toContain('count')
  })

  it('offers source steps after g and after a source side effect', () => {
    expect(labels('g.')).toContain('V')
    expect(labels("g.withSideEffect('x', 1).")).toContain('V')
  })
})

describe('schema-aware string completions', () => {
  it('suggests vertex labels inside hasLabel after a vertex step', () => {
    const doc = "g.V().hasLabel('"
    const result = completionsAt(doc, doc.length, schema)!

    expect(result.kind).toBe('label')
    expect(result.options.map((option) => option.label)).toEqual(['person', 'software'])
    expect(result.from).toBe(doc.indexOf("'") + 1)
    expect(result.to).toBe(doc.length)
  })

  it('suggests edge labels inside hasLabel after an edge step', () => {
    const doc = "g.E().hasLabel('"
    expect(labels(doc)).toEqual(['knows', 'created'])
  })

  it('suggests edge labels for traversal steps such as out', () => {
    expect(labels("g.V().out('")).toEqual(['knows', 'created'])
  })

  it('suggests vertex and edge property keys by input type', () => {
    expect(labels("g.V().has('")).toEqual(['name', 'age', 'person', 'software'])
    expect(labels("g.E().has('")).toEqual(['weight', 'knows', 'created'])
    expect(labels("g.V().values('")).toEqual(['name', 'age'])
  })

  it('suggests both key families when the input type is unknown', () => {
    expect(labels("g.V().nope().has('")).toEqual([
      'name',
      'age',
      'weight',
      'person',
      'software',
      'knows',
      'created',
    ])
  })

  it('filters schema values by the typed prefix', () => {
    expect(labels("g.V().hasLabel('per")).toEqual(['person'])
  })

  it('does not suggest schema values for value arguments or step labels', () => {
    expect(completionsAt("g.V().has('name', '", "g.V().has('name', '".length, schema)).toBeNull()
    expect(completionsAt("g.V().as('", "g.V().as('".length, schema)).toBeNull()
    expect(completionsAt("g.V().select('", "g.V().select('".length, schema)).toBeNull()
  })
})

describe('enum and root completions', () => {
  it('suggests predicate members after P.', () => {
    expect(labels('P.')).toContain('eq')
    expect(labels('P.')).toContain('within')
  })

  it('filters enum members by prefix', () => {
    expect(labels('TextP.contain')).toEqual(['containing'])
    expect(labels('Order.')).toEqual(['asc', 'desc', 'shuffle'])
  })

  it('suggests g and __ at expression start', () => {
    const result = completionsAt('', 0, schema)!
    expect(result.kind).toBe('root')
    expect(result.options.map((option) => option.label)).toEqual(['g', '__'])
  })

  it('does not trigger root completion after an existing root', () => {
    expect(completionsAt('g', 1, schema)).toBeNull()
  })
})

describe('completion edge cases', () => {
  it('offers traversal addV/addE and their labels', () => {
    expect(labels("g.addV('person').")).toContain('addV')
    expect(labels("g.addV('person').")).toContain('addE')
    expect(labels("g.addV('person').addE('")).toEqual(['knows', 'created'])
  })

  it('uses the element family for by after map and path steps', () => {
    expect(labels("g.V().group().by('")).toEqual(['name', 'age'])
    expect(labels("g.E().group().by('")).toEqual(['weight'])
    expect(labels("g.V().path().by('")).toEqual(['name', 'age'])
  })

  it('uses property keys for hasLabel on a vertex property and rejects invalid steps', () => {
    expect(labels("g.V().properties().hasLabel('")).toEqual(['name', 'age'])
    expect(labels("g.E().properties().hasLabel('")).toEqual([])
    expect(labels("g.V().hasKey('")).toEqual([])
  })

  it('does not complete roots or enums inside comments and strings', () => {
    expect(completionsAt('// ', 3, schema)).toBeNull()
    expect(completionsAt('/', 1, schema)).toBeNull()
    expect(completionsAt('// P.', 5, schema)).toBeNull()
    expect(completionsAt('/* P.', 5, schema)).toBeNull()
    expect(completionsAt("foo('x(", 7, schema)).toBeNull()
  })

  it('replaces the whole string or enum token when completing mid-token', () => {
    const stringDoc = "g.V().hasLabel('person')"
    const stringPos = stringDoc.indexOf('person') + 3
    const stringResult = completionsAt(stringDoc, stringPos, schema)!
    expect(stringResult.options.map((option) => option.label)).toEqual(['person'])
    expect(stringResult.replaceEnd).toBe(stringDoc.indexOf("')"))

    const enumDoc = 'P.eq'
    const enumResult = completionsAt(enumDoc, 3, schema)!
    expect(enumResult.options.map((option) => option.label)).toEqual(['eq'])
    expect(enumResult.replaceEnd).toBe(4)
  })

  it('does not offer steps after iterate and omits internal types from details', () => {
    expect(completionsAt('g.V().iterate().', 'g.V().iterate().'.length, schema)).toBeNull()

    const result = completionsAt('g.V().nope().', 'g.V().nope().'.length, schema)!
    const fold = result.options.find((option) => option.label === 'fold')!
    expect(fold.detail).toBeUndefined()
  })
})

describe('overload-aware completion', () => {
  it('uses the selected label type for a single-label select', () => {
    const doc = "g.V().as('a').select('a')."
    expect(labels(doc)).toContain('out')
  })

  it('uses vertex keys for by after a side-effect group', () => {
    expect(labels("g.V().group('m').by('")).toEqual(['name', 'age'])
  })
})

describe('has and property overloads', () => {
  it('offers labels and keys for the first has argument', () => {
    expect(labels("g.V().has('per")).toEqual(['person'])
    expect(labels("g.V().has('na")).toEqual(['name'])
  })

  it('offers keys for the second has argument when the first is a label', () => {
    expect(labels("g.V().has('person', '")).toEqual(['name', 'age'])
    expect(labels("g.V().has('name', '")).toEqual([])
  })

  it('offers keys for vararg hasKey and Cardinality property forms', () => {
    expect(labels("g.V().properties().hasKey('name', '")).toEqual(['name', 'age'])
    expect(labels("g.V().property(Cardinality.list, '")).toEqual(['name', 'age'])
  })
})

describe('completionEdit', () => {
  it('replaces the whole string content when completing mid-token', () => {
    const doc = "g.V().hasLabel('person')"
    const pos = doc.indexOf('person') + 3
    const data = completionsAt(doc, pos, schema)!
    const edit = completionEdit(doc, data, 'person', data.from, data.to)

    expect(doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to)).toBe(doc)
    expect(edit.cursor).toBe(edit.from + 'person'.length)
  })

  it('replaces the whole enum member when completing mid-token', () => {
    const doc = 'P.eq'
    const data = completionsAt(doc, 3, schema)!
    const edit = completionEdit(doc, data, 'eq', data.from, data.to)

    expect(doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to)).toBe(doc)
    expect(edit.cursor).toBe(4)
  })

  it('inserts parentheses for a step and puts the cursor inside', () => {
    const doc = 'g.V().ou'
    const data = completionsAt(doc, doc.length, schema)!
    const edit = completionEdit(doc, data, 'out', data.from, data.to)

    expect(doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to)).toBe('g.V().out()')
    expect(edit.cursor).toBe(edit.from + 'out('.length)
  })
})
