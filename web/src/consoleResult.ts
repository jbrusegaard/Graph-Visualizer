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

type MapColumn = { id: string; label: string }

function scalarKeyId(kind: string, value: string): string {
  return `${kind}\u0000${value}`
}

function mapColumns(results: Value[]): MapColumn[] | null {
  const byId = new Map<string, { kind: string; value: string }>()
  for (const m of results) {
    for (const entry of m.entries ?? []) {
      if (entry.key.type !== 'scalar' || !entry.key.scalar) {
        return null
      }
      const kind = entry.key.scalar.kind
      const value = String(entry.key.scalar.value)
      const id = scalarKeyId(kind, value)
      if (!byId.has(id)) {
        byId.set(id, { kind, value })
      }
    }
  }
  if (byId.size === 0) {
    return null
  }
  const labelCounts = new Map<string, number>()
  for (const { value } of byId.values()) {
    labelCounts.set(value, (labelCounts.get(value) ?? 0) + 1)
  }
  const cols: MapColumn[] = []
  for (const [id, { kind, value }] of byId) {
    const label = (labelCounts.get(value) ?? 0) > 1 ? `${value} (${kind})` : value
    cols.push({ id, label })
  }
  const rank = (label: string) => {
    const idx = PREFERRED.indexOf(label)
    return idx === -1 ? PREFERRED.length : idx
  }
  cols.sort((a, b) => {
    const ra = rank(a.label)
    const rb = rank(b.label)
    if (ra !== rb) return ra - rb
    if (ra < PREFERRED.length) return 0
    if (a.label !== b.label) return a.label < b.label ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  return cols
}

function mapEntryValue(m: Value, keyId: string): Value {
  for (const entry of m.entries ?? []) {
    if (
      entry.key.type === 'scalar' &&
      entry.key.scalar &&
      scalarKeyId(entry.key.scalar.kind, String(entry.key.scalar.value)) === keyId
    ) {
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
    const cols = mapColumns(results)
    if (!cols) {
      return { columns: ['value'], rows: results.map((m) => [m]) }
    }
    return {
      columns: cols.map((c) => c.label),
      rows: results.map((m) => cols.map((c) => mapEntryValue(m, c.id))),
    }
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
