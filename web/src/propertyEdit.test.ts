import { describe, expect, it } from 'vitest'
import type { GremlinID, Scalar } from './api/types'
import {
  buildPropertyUpdate,
  draftFromScalar,
  propertyTypeGuides,
  suggestionLabel,
  suggestionValue,
} from './propertyEdit'

const alice: GremlinID = { type: 'string', value: 'alice' }

describe('draftFromScalar', () => {
  it('maps editable Gremlin scalar kinds to editor types and input text', () => {
    const cases: Array<[Scalar, ReturnType<typeof draftFromScalar>]> = [
      [{ kind: 'string', value: 'Alice' }, { type: 'string', value: 'Alice', originalKind: 'string' }],
      [{ kind: 'int', value: '31' }, { type: 'integer', value: '31', originalKind: 'int' }],
      [{ kind: 'long', value: '9007199254740993' }, { type: 'integer', value: '9007199254740993', originalKind: 'long' }],
      [{ kind: 'double', value: 9.5 }, { type: 'decimal', value: '9.5', originalKind: 'double' }],
      [{ kind: 'bool', value: true }, { type: 'boolean', value: 'true', originalKind: 'bool' }],
      [{ kind: 'bool', value: false }, { type: 'boolean', value: 'false', originalKind: 'bool' }],
      [{ kind: 'date', value: '2026-01-02T03:04:05Z' }, { type: 'date', value: '2026-01-02T03:04:05Z', originalKind: 'date' }],
      [
        { kind: 'uuid', value: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' },
        { type: 'uuid', value: '6ba7b810-9dad-11d1-80b4-00c04fd430c8', originalKind: 'uuid' },
      ],
    ]
    for (const [scalar, want] of cases) {
      expect(draftFromScalar(scalar)).toEqual(want)
    }
  })

  it('returns null for unsupported scalar kinds', () => {
    for (const scalar of [
      { kind: 'bigint', value: '12345678901234567890' } as Scalar,
      { kind: 'null', value: null } as Scalar,
      { kind: 'other', value: '?' } as Scalar,
      { kind: 'double', value: 'NaN' } as Scalar,
      { kind: 'double', value: '+Inf' } as Scalar,
      { kind: 'double', value: '-Inf' } as Scalar,
    ]) {
      expect(draftFromScalar(scalar)).toBeNull()
    }
    expect(draftFromScalar(undefined)).toBeNull()
  })
})

describe('buildPropertyUpdate', () => {
  it('preserves int kind and sends numeric text as strings', () => {
    const result = buildPropertyUpdate('vertex', alice, 'age', 'single', [
      { type: 'integer', value: '32', originalKind: 'int' },
    ])
    expect(result).toEqual({
      request: {
        kind: 'vertex',
        id: alice,
        key: 'age',
        cardinality: 'single',
        values: [{ kind: 'int', value: '32' }],
      },
    })
  })

  it('uses long when switching another type to integer', () => {
    const result = buildPropertyUpdate('vertex', alice, 'name', 'single', [
      { type: 'integer', value: '9007199254740993', originalKind: 'string' },
    ])
    expect(result).toEqual({
      request: {
        kind: 'vertex',
        id: alice,
        key: 'name',
        cardinality: 'single',
        values: [{ kind: 'long', value: '9007199254740993' }],
      },
    })
  })

  it('maps decimal, boolean, date, and uuid drafts', () => {
    const decimal = buildPropertyUpdate('vertex', alice, 'score', 'single', [
      { type: 'decimal', value: ' 9.75 ', originalKind: 'string' },
    ])
    expect(decimal).toEqual({
      request: {
        kind: 'vertex',
        id: alice,
        key: 'score',
        cardinality: 'single',
        values: [{ kind: 'double', value: '9.75' }],
      },
    })
    const bool = buildPropertyUpdate('edge', alice, 'active', 'single', [
      { type: 'boolean', value: 'false', originalKind: 'string' },
    ])
    expect(bool).toEqual({
      request: {
        kind: 'edge',
        id: alice,
        key: 'active',
        cardinality: 'single',
        values: [{ kind: 'bool', value: false }],
      },
    })
    const date = buildPropertyUpdate('vertex', alice, 'when', 'single', [
      { type: 'date', value: ' 2026-01-02T03:04:05Z ', originalKind: 'string' },
    ])
    expect(date).toEqual({
      request: {
        kind: 'vertex',
        id: alice,
        key: 'when',
        cardinality: 'single',
        values: [{ kind: 'date', value: '2026-01-02T03:04:05Z' }],
      },
    })
    const uid = buildPropertyUpdate('vertex', alice, 'uid', 'single', [
      { type: 'uuid', value: ' 6ba7b810-9dad-11d1-80b4-00c04fd430c8 ', originalKind: 'string' },
    ])
    expect(uid).toEqual({
      request: {
        kind: 'vertex',
        id: alice,
        key: 'uid',
        cardinality: 'single',
        values: [{ kind: 'uuid', value: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' }],
      },
    })
  })

  it('keeps multiple values with supplied set/list cardinality', () => {
    const result = buildPropertyUpdate('vertex', alice, 'tags', 'list', [
      { type: 'string', value: 'alpha', originalKind: 'string' },
      { type: 'string', value: 'beta', originalKind: 'string' },
    ])
    expect(result).toEqual({
      request: {
        kind: 'vertex',
        id: alice,
        key: 'tags',
        cardinality: 'list',
        values: [
          { kind: 'string', value: 'alpha' },
          { kind: 'string', value: 'beta' },
        ],
      },
    })
  })

  it('rejects invalid input before mutation', () => {
    expect(
      buildPropertyUpdate('vertex', alice, 'age', 'single', [
        { type: 'integer', value: 'abc', originalKind: 'int' },
      ]),
    ).toEqual({ error: 'Enter a whole number.' })
    expect(
      buildPropertyUpdate('vertex', alice, 'score', 'single', [
        { type: 'decimal', value: '1.2.3', originalKind: 'double' },
      ]),
    ).toEqual({ error: 'Enter a decimal number.' })
    expect(
      buildPropertyUpdate('vertex', alice, 'name', 'single', [
        { type: 'string', value: 'a', originalKind: 'string' },
        { type: 'string', value: 'b', originalKind: 'string' },
      ]),
    ).toEqual({ error: 'Single cardinality requires one value.' })
    expect(
      buildPropertyUpdate('edge', alice, 'weight', 'set', [
        { type: 'decimal', value: '1', originalKind: 'double' },
      ]),
    ).toEqual({ error: 'Edges support one single-valued property value.' })
    expect(
      buildPropertyUpdate('edge', alice, 'weight', 'single', [
        { type: 'decimal', value: '1', originalKind: 'double' },
        { type: 'decimal', value: '2', originalKind: 'double' },
      ]),
    ).toEqual({ error: 'Edges support one single-valued property value.' })
    expect(
      buildPropertyUpdate(
        'vertex',
        alice,
        'tags',
        'set',
        Array.from({ length: 101 }, (_, i) => ({
          type: 'string' as const,
          value: `v${i}`,
          originalKind: 'string' as const,
        })),
      ),
    ).toEqual({ error: 'Enter between 1 and 100 values.' })
  })
})

describe('property type guidance', () => {
  it('describes the accepted format and example for constrained types', () => {
    expect(propertyTypeGuides.integer).toMatchObject({ hint: 'Whole number', example: '42' })
    expect(propertyTypeGuides.decimal).toMatchObject({ hint: 'Decimal number', example: '3.14' })
    expect(propertyTypeGuides.date).toMatchObject({
      hint: 'RFC 3339 date-time',
      example: '2025-04-04T00:00:00Z',
      actions: ['today', 'now'],
    })
    expect(propertyTypeGuides.uuid).toMatchObject({
      hint: 'UUID',
      example: '550e8400-e29b-41d4-a716-446655440000',
      actions: ['generate-uuid'],
    })
    expect(propertyTypeGuides.string.hint).toBeUndefined()
    expect(propertyTypeGuides.boolean.hint).toBeUndefined()
  })

  it('formats current-time and local-midnight date suggestions as RFC 3339', () => {
    const now = new Date('2026-04-04T12:34:56.789Z')
    expect(suggestionValue('now', now)).toBe('2026-04-04T12:34:56Z')
    expect(suggestionValue('today', new Date(2026, 3, 4, 12, 0, 0))).toMatch(
      /^2026-04-04T00:00:00[+-]\d{2}:\d{2}$/,
    )
  })

  it('generates a valid v4 UUID and labels suggestion actions', () => {
    expect(suggestionValue('generate-uuid')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect(suggestionLabel('today')).toBe('Use today')
    expect(suggestionLabel('now')).toBe('Use now')
    expect(suggestionLabel('generate-uuid')).toBe('Generate')
  })
})
