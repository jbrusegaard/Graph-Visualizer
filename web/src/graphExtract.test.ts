import { describe, expect, it } from 'vitest'
import { extractGraph } from './graphExtract'
import type { GremlinID, Scalar, Value } from './api/types'

const s = (kind: Scalar['kind'], value: unknown): Value => ({ type: 'scalar', scalar: { kind, value } })
const str = (value: string): GremlinID => ({ type: 'string', value })
const long = (value: string): GremlinID => ({ type: 'long', value })
const v = (id: GremlinID): Value => ({ type: 'vertex', id, label: 'gvperson', props: { name: [s('string', id.value)] } })
const e = (id: GremlinID, out: GremlinID, inn: GremlinID): Value => ({ type: 'edge', id, label: 'gvknows', outV: out, inV: inn })

describe('extractGraph', () => {
  it('extracts top-level vertices and edges, deduped in first-seen order', () => {
    const g = extractGraph([v(str('alice')), e(str('k1'), str('alice'), str('bob')), v(str('alice'))])
    expect(g.graphable).toBe(true)
    expect(g.vertices.map((x) => x.id.value)).toEqual(['alice'])
    expect(g.edges.map((x) => x.id.value)).toEqual(['k1'])
  })

  it('walks list, set, path items and map keys/values, preserving typed IDs', () => {
    const nested: Value[] = [
      { type: 'list', items: [v(str('alice'))] },
      { type: 'set', items: [v(str('bob'))] },
      { type: 'path', items: [v(str('carol')), e(str('k1'), str('carol'), str('bob'))] },
      { type: 'map', entries: [{ key: s('string', 'x'), value: { type: 'list', items: [v(long('7'))] } }] },
    ]
    const g = extractGraph(nested)
    expect(g.vertices.map((x) => x.id.type + ':' + x.id.value)).toEqual(['string:alice', 'string:bob', 'string:carol', 'long:7'])
    expect(g.edges.map((x) => x.id.value)).toEqual(['k1'])
  })

  it('is not graphable for valueMap-style maps, scalars and empty results', () => {
    const map: Value = { type: 'map', entries: [{ key: s('string', 'name'), value: s('string', 'Alice') }] }
    expect(extractGraph([map, s('long', '3')]).graphable).toBe(false)
    expect(extractGraph([]).graphable).toBe(false)
  })

  it('ignores malformed elements missing required ids or endpoints', () => {
    const g = extractGraph([
      { type: 'vertex', label: 'no-id', props: {} },
      { type: 'edge', id: str('k1'), label: 'gvknows', props: {} },
    ])
    expect(g.graphable).toBe(false)
  })
})
