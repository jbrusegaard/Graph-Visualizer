import { describe, expect, it } from 'vitest'
import { flattenResults } from './consoleResult'
import type { Scalar, Value } from './api/types'

function s(kind: Scalar['kind'], value: unknown): Value {
  return { type: 'scalar', scalar: { kind, value } }
}

function map(entries: Record<string, Value>): Value {
  return {
    type: 'map',
    entries: Object.entries(entries).map(([k, v]) => ({ key: s('string', k), value: v })),
  }
}

describe('flattenResults', () => {
  it('maps become columns with id/label/key/value first and the rest sorted', () => {
    const table = flattenResults([
      map({ name: s('string', 'Alice'), age: s('long', '31'), id: s('string', 'alice') }),
      map({ name: s('string', 'Bob'), age: s('long', '44'), id: s('string', 'bob') }),
    ])
    expect(table.columns).toEqual(['id', 'age', 'name'])
    expect(table.rows[0][0].scalar?.value).toBe('alice')
    expect(table.rows[1][2].scalar?.value).toBe('Bob')
  })

  it('vertices become id/label plus union of property columns', () => {
    const table = flattenResults([
      {
        type: 'vertex',
        id: { type: 'string', value: 'alice' },
        label: 'gvperson',
        props: { name: [s('string', 'Alice')], tags: [s('string', 'alpha'), s('string', 'beta')] },
      },
      {
        type: 'vertex',
        id: { type: 'string', value: 'bob' },
        label: 'gvperson',
        props: { name: [s('string', 'Bob')], age: [s('long', '44')] },
      },
    ])
    expect(table.columns).toEqual(['id', 'label', 'age', 'name', 'tags'])
    expect(table.rows).toHaveLength(2)
    const tagsCell = table.rows[0][4]
    expect(tagsCell.type).toBe('list')
    expect(tagsCell.items).toHaveLength(2)
    const missingAge = table.rows[0][2]
    expect(missingAge.type).toBe('scalar')
    expect(missingAge.scalar?.kind).toBe('null')
  })

  it('edges add outV/inV columns', () => {
    const table = flattenResults([
      {
        type: 'edge',
        id: { type: 'string', value: 'k1' },
        label: 'gvknows',
        outV: { type: 'string', value: 'alice' },
        inV: { type: 'string', value: 'bob' },
        props: { weight: [s('double', 0.5)] },
      },
    ])
    expect(table.columns).toEqual(['id', 'label', 'outV', 'inV', 'weight'])
    expect(table.rows[0][2].scalar?.value).toBe('alice')
  })

  it('scalars become a single value column', () => {
    const table = flattenResults([s('long', '3'), s('string', 'x')])
    expect(table.columns).toEqual(['value'])
    expect(table.rows).toHaveLength(2)
    expect(table.rows[0][0].scalar?.value).toBe('3')
  })

  it('mixed result types become a single value column', () => {
    const table = flattenResults([
      s('string', 'x'),
      { type: 'vertex', id: { type: 'string', value: 'a' }, label: 'p', props: {} },
    ])
    expect(table.columns).toEqual(['value'])
    expect(table.rows).toHaveLength(2)
  })

  it('empty results have no columns', () => {
    expect(flattenResults([])).toEqual({ columns: [], rows: [] })
  })

  it('falls back to a value column when a map key is not scalar', () => {
    const vertexKey: Value = {
      type: 'vertex',
      id: { type: 'string', value: 'alice' },
      label: 'person',
      props: {},
    }
    const keyedByVertex: Value = {
      type: 'map',
      entries: [{ key: vertexKey, value: s('long', '2') }],
    }
    const table = flattenResults([keyedByVertex])
    expect(table.columns).toEqual(['value'])
    expect(table.rows[0][0]).toBe(keyedByVertex)
  })

  it('keeps scalar map keys with the same text but different kinds distinct', () => {
    const collision: Value = {
      type: 'map',
      entries: [
        { key: s('long', '1'), value: s('string', 'numeric') },
        { key: s('string', '1'), value: s('string', 'text') },
      ],
    }
    const onlyLong: Value = {
      type: 'map',
      entries: [{ key: s('long', '1'), value: s('string', 'only-long') }],
    }
    const table = flattenResults([collision, onlyLong])
    expect(table.columns).toEqual(['1 (long)', '1 (string)'])
    expect(table.rows[0].map((cell) => cell.scalar?.value)).toEqual(['numeric', 'text'])
    expect(table.rows[1].map((cell) => cell.scalar?.value)).toEqual(['only-long', null])
  })

  it('falls back to a value column for an empty map', () => {
    const empty: Value = { type: 'map', entries: [] }
    const table = flattenResults([empty])
    expect(table.columns).toEqual(['value'])
    expect(table.rows[0][0]).toBe(empty)
  })
})
