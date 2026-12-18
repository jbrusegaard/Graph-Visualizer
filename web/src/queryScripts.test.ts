import { describe, expect, it } from 'vitest'
import { escapeGremlinString, labelScript, landingChips } from './queryScripts'
import type { Schema } from './api/types'

const schema: Schema = {
  vertexLabels: [
    { label: 'gvperson', count: 3 },
    { label: "o'neil\\x", count: 1 },
    { label: 'third', count: 1 },
  ],
  edgeLabels: [],
  vertexPropertyKeys: [],
  edgePropertyKeys: [],
}

describe('query scripts', () => {
  it('escapes quotes and backslashes in labels', () => {
    expect(escapeGremlinString("o'neil\\x")).toBe("o\\'neil\\\\x")
  })

  it('builds vertex and edge label scripts with the active traversal source', () => {
    expect(labelScript('g2', 'vertex', 'gvperson')).toBe("g2.V().hasLabel('gvperson')")
    expect(labelScript('g', 'edge', "a'b")).toBe("g.E().hasLabel('a\\'b')")
    expect(labelScript('', 'vertex', 'p')).toBe("g.V().hasLabel('p')")
  })

  it('builds landing chips with generic samples, up to two labels and a count', () => {
    const chips = landingChips('g2', schema)
    expect(chips.map((c) => c.label)).toEqual([
      'Sample vertices',
      'Sample edges',
      'gvperson',
      "o'neil\\x",
      'Count vertices',
    ])
    expect(chips[0].script).toBe('g2.V().limit(25)')
    expect(chips[1].script).toBe('g2.E().limit(50)')
    expect(chips[2].script).toBe("g2.V().hasLabel('gvperson').limit(25)")
    expect(chips[4].script).toBe('g2.V().count()')
  })

  it('shows only generic chips while the schema is not loaded', () => {
    expect(landingChips('g', null).map((c) => c.label)).toEqual([
      'Sample vertices',
      'Sample edges',
      'Count vertices',
    ])
  })
})
