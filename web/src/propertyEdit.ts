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
