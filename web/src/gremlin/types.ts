export type ValueType =
  | 'Vertex'
  | 'Edge'
  | 'VertexProperty'
  | 'Property'
  | 'Path'
  | 'Map'
  | 'List'
  | 'Set'
  | 'String'
  | 'Number'
  | 'Boolean'
  | 'Object'
  | 'None'
  | 'Unknown'
  | 'Source'
  | 'Any'

export type TypeInfo = {
  kind: ValueType
  element?: TypeInfo
  key?: TypeInfo
  value?: TypeInfo
}

export const SOURCE: TypeInfo = { kind: 'Source' }
export const ANY: TypeInfo = { kind: 'Any' }
export const UNKNOWN: TypeInfo = { kind: 'Unknown' }
export const OBJECT: TypeInfo = { kind: 'Object' }
export const STRING: TypeInfo = { kind: 'String' }
export const NUMBER: TypeInfo = { kind: 'Number' }
export const BOOLEAN: TypeInfo = { kind: 'Boolean' }
export const VERTEX: TypeInfo = { kind: 'Vertex' }
export const EDGE: TypeInfo = { kind: 'Edge' }
export const VERTEX_PROPERTY: TypeInfo = { kind: 'VertexProperty' }
export const PROPERTY: TypeInfo = { kind: 'Property' }
export const PATH: TypeInfo = { kind: 'Path' }
export const NONE: TypeInfo = { kind: 'None' }

export function listOf(element: TypeInfo = OBJECT): TypeInfo {
  return { kind: 'List', element }
}

export function setOf(element: TypeInfo = OBJECT): TypeInfo {
  return { kind: 'Set', element }
}

export function mapOf(key: TypeInfo = OBJECT, value: TypeInfo = OBJECT): TypeInfo {
  return { kind: 'Map', key, value }
}

export function isUnknown(type: TypeInfo): boolean {
  return type.kind === 'Unknown'
}

export function isNone(type: TypeInfo): boolean {
  return type.kind === 'None'
}

export function isSource(type: TypeInfo): boolean {
  return type.kind === 'Source'
}

export function displayType(type: TypeInfo): string {
  switch (type.kind) {
    case 'List':
    case 'Set':
      return `${type.kind}<${displayType(type.element ?? OBJECT)}>`
    case 'Map':
      return `Map<${displayType(type.key ?? OBJECT)}, ${displayType(type.value ?? OBJECT)}>`
    default:
      return type.kind
  }
}

export function unfoldType(type: TypeInfo): TypeInfo {
  if (type.kind === 'List' || type.kind === 'Set') {
    return type.element ?? OBJECT
  }
  return OBJECT
}

export function elementPropertyType(type: TypeInfo): TypeInfo {
  if (type.kind === 'Vertex') {
    return VERTEX_PROPERTY
  }
  return PROPERTY
}

export type InputKind = ValueType | 'Any' | 'Source'

export type StepKind =
  | 'source'
  | 'filter'
  | 'map'
  | 'flatMap'
  | 'branch'
  | 'repeat'
  | 'modulator'
  | 'terminal'

export type OutputRule =
  | { kind: 'same' }
  | { kind: 'fixed'; type: TypeInfo }
  | { kind: 'wrap'; collection: 'List' | 'Set' }
  | { kind: 'unfold' }
  | { kind: 'elementProperty' }
  | { kind: 'fn'; fn: (input: TypeInfo) => TypeInfo }

export type ArgFamily = 'vertex' | 'edge' | 'auto'

export interface ArgRule {
  index?: number
  kind: 'label' | 'key'
  family: ArgFamily
}

export interface StepSpec {
  name: string
  signature: string
  description: string
  kind: StepKind
  accepts: InputKind[] | 'Any'
  output: OutputRule
  args?: ArgRule[]
}

export function acceptsInput(spec: StepSpec, input: TypeInfo): boolean {
  if (input.kind === 'None') {
    return false
  }
  if (input.kind === 'Unknown' || input.kind === 'Any') {
    return true
  }
  if (spec.accepts === 'Any') {
    return true
  }
  return spec.accepts.includes(input.kind)
}

export function containsInternalType(type: TypeInfo): boolean {
  if (type.kind === 'Unknown' || type.kind === 'Any' || type.kind === 'None' || type.kind === 'Source') {
    return true
  }
  return (
    (type.element ? containsInternalType(type.element) : false) ||
    (type.key ? containsInternalType(type.key) : false) ||
    (type.value ? containsInternalType(type.value) : false)
  )
}

export function applyOutput(rule: OutputRule, input: TypeInfo): TypeInfo {
  switch (rule.kind) {
    case 'same':
      return input
    case 'fixed':
      return rule.type
    case 'wrap':
      return rule.collection === 'List' ? listOf(input) : setOf(input)
    case 'unfold':
      return unfoldType(input)
    case 'elementProperty':
      return elementPropertyType(input)
    case 'fn':
      return rule.fn(input)
  }
}
