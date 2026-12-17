import type { Value } from './api/types'

export type ConsoleTable = { columns: string[]; rows: Value[][] }

const PREFERRED = ['key', 'value', 'id', 'label']

function nullValue(): Value {
  return { type: 'scalar', scalar: { kind: 'null', value: null } }
}

function scalarString(v: string): Value {
  return { type: 'scalar', scalar: { kind: 'string', value: v } }
}

function orderedColumns(cols: Set<string>): string[] {
  const preferred = PREFERRED.filter((p) => cols.has(p))
  const rest = Array.from(cols)
    .filter((c) => !PREFERRED.includes(c))
    .sort()
  return [...preferred, ...rest]
}

function mapEntryValue(m: Value, key: string): Value {
  for (const entry of m.entries ?? []) {
    if (entry.key.type === 'scalar' && entry.key.scalar && String(entry.key.scalar.value) === key) {
      return entry.value
    }
  }
  return nullValue()
}

function elementCell(el: Value, col: string): Value {
  if (col === 'id') {
    return scalarString(el.id?.value ?? '')
  }
  if (col === 'label') {
    return scalarString(el.label ?? '')
  }
  if (col === 'outV') {
    return scalarString(el.outV?.value ?? '')
  }
  if (col === 'inV') {
    return scalarString(el.inV?.value ?? '')
  }
  const vals = el.props?.[col]
  if (!vals || !vals.length) {
    return nullValue()
  }
  if (vals.length === 1) {
    return vals[0]
  }
  return { type: 'list', items: vals }
}

export function flattenResults(results: Value[]): ConsoleTable {
  if (!results.length) {
    return { columns: [], rows: [] }
  }
  if (results.every((r) => r.type === 'map')) {
    const cols = new Set<string>()
    for (const m of results) {
      for (const entry of m.entries ?? []) {
        if (entry.key.type === 'scalar' && entry.key.scalar) {
          cols.add(String(entry.key.scalar.value))
        }
      }
    }
    const columns = orderedColumns(cols)
    return { columns, rows: results.map((m) => columns.map((c) => mapEntryValue(m, c))) }
  }
  if (results.every((r) => r.type === 'vertex' || r.type === 'edge')) {
    const propCols = new Set<string>()
    for (const r of results) {
      for (const key of Object.keys(r.props ?? {})) {
        propCols.add(key)
      }
    }
    const base = results.some((r) => r.type === 'edge') ? ['id', 'label', 'outV', 'inV'] : ['id', 'label']
    const columns = [...base, ...orderedColumns(propCols).filter((c) => !base.includes(c))]
    return { columns, rows: results.map((r) => columns.map((c) => elementCell(r, c))) }
  }
  return { columns: ['value'], rows: results.map((r) => [r]) }
}
