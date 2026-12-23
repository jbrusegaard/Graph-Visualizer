import type {
  GremlinID,
  PropertyCardinality,
  PropertyUpdateRequest,
  PropertyValueInput,
  Scalar,
} from './api/types'

export type EditableType = 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'uuid'

export type PropertyDraftValue = {
  type: EditableType
  value: string
  originalKind?: Scalar['kind']
}

export type SuggestionAction = 'today' | 'now' | 'generate-uuid'

export type PropertyTypeGuide = {
  hint?: string
  example?: string
  placeholder?: string
  actions?: SuggestionAction[]
}

export const propertyTypeGuides: Record<EditableType, PropertyTypeGuide> = {
  string: { placeholder: 'Enter text' },
  integer: { hint: 'Whole number', example: '42', placeholder: '42' },
  decimal: { hint: 'Decimal number', example: '3.14', placeholder: '3.14' },
  boolean: {},
  date: {
    hint: 'RFC 3339 date-time',
    example: '2025-04-04T00:00:00Z',
    placeholder: '2025-04-04T00:00:00Z',
    actions: ['today', 'now'],
  },
  uuid: {
    hint: 'UUID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    placeholder: '550e8400-e29b-41d4-a716-446655440000',
    actions: ['generate-uuid'],
  },
}

export function suggestionLabel(action: SuggestionAction): string {
  switch (action) {
    case 'today':
      return 'Use today'
    case 'now':
      return 'Use now'
    case 'generate-uuid':
      return 'Generate'
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatLocalMidnight(date: Date): string {
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const offset = -midnight.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const abs = Math.abs(offset)
  return `${midnight.getFullYear()}-${pad2(midnight.getMonth() + 1)}-${pad2(midnight.getDate())}T00:00:00${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
}

function generateUuid(): string {
  const crypto = globalThis.crypto
  if (crypto && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (crypto && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`
}

export function suggestionValue(action: SuggestionAction, now: Date = new Date()): string {
  switch (action) {
    case 'today':
      return formatLocalMidnight(now)
    case 'now':
      return now.toISOString().replace(/\.\d+Z$/, 'Z')
    case 'generate-uuid':
      return generateUuid()
  }
}

export function draftFromScalar(scalar: Scalar | undefined): PropertyDraftValue | null {
  if (!scalar) {
    return null
  }
  const text = scalar.value == null ? '' : String(scalar.value)
  switch (scalar.kind) {
    case 'string':
      return { type: 'string', value: text, originalKind: scalar.kind }
    case 'int':
    case 'long':
      return { type: 'integer', value: text, originalKind: scalar.kind }
    case 'double': {
      const numeric = typeof scalar.value === 'number' ? scalar.value : Number(scalar.value)
      if (!Number.isFinite(numeric)) {
        return null
      }
      return { type: 'decimal', value: text, originalKind: scalar.kind }
    }
    case 'bool':
      return { type: 'boolean', value: scalar.value ? 'true' : 'false', originalKind: scalar.kind }
    case 'date':
      return { type: 'date', value: text, originalKind: scalar.kind }
    case 'uuid':
      return { type: 'uuid', value: text, originalKind: scalar.kind }
    default:
      return null
  }
}

export function buildPropertyUpdate(
  kind: 'vertex' | 'edge',
  id: GremlinID,
  key: string,
  cardinality: PropertyCardinality,
  drafts: PropertyDraftValue[],
): { request: PropertyUpdateRequest } | { error: string } {
  if (kind === 'edge' && (cardinality !== 'single' || drafts.length !== 1)) {
    return { error: 'Edges support one single-valued property value.' }
  }
  if (kind === 'vertex' && cardinality === 'single' && drafts.length !== 1) {
    return { error: 'Single cardinality requires one value.' }
  }
  if (drafts.length < 1 || drafts.length > 100) {
    return { error: 'Enter between 1 and 100 values.' }
  }

  const values: PropertyValueInput[] = []
  for (const draft of drafts) {
    switch (draft.type) {
      case 'string':
        values.push({ kind: 'string', value: draft.value })
        break
      case 'integer': {
        const text = draft.value.trim()
        if (!/^[+-]?\d+$/.test(text)) {
          return { error: 'Enter a whole number.' }
        }
        values.push({ kind: draft.originalKind === 'int' ? 'int' : 'long', value: text })
        break
      }
      case 'decimal': {
        const text = draft.value.trim()
        if (text === '' || !Number.isFinite(Number(text))) {
          return { error: 'Enter a decimal number.' }
        }
        values.push({ kind: 'double', value: text })
        break
      }
      case 'boolean':
        if (draft.value !== 'true' && draft.value !== 'false') {
          return { error: 'Enter true or false.' }
        }
        values.push({ kind: 'bool', value: draft.value === 'true' })
        break
      case 'date': {
        const text = draft.value.trim()
        if (text === '') {
          return { error: 'Enter a date.' }
        }
        values.push({ kind: 'date', value: text })
        break
      }
      case 'uuid': {
        const text = draft.value.trim()
        if (text === '') {
          return { error: 'Enter a UUID.' }
        }
        values.push({ kind: 'uuid', value: text })
        break
      }
    }
  }

  return {
    request: {
      kind,
      id,
      key,
      cardinality,
      values,
    },
  }
}
