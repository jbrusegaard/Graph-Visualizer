import { autocompletion, pickedCompletion } from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import type { Schema } from '../api/types'
import { isInsideStringOrComment, methodContextAt, stringArgContextAt } from './chain'
import type { ChainInfo, ChainStep, StringArgContext } from './chain'
import { ENUM_ROOTS, isSpecificFor, stepFor, stepsForInput } from './steps'
import { acceptsInput, applyOutput, containsInternalType, displayType } from './types'
import type { ArgRule, StepSpec, TypeInfo } from './types'

export interface CompletionSchema {
  vertexLabels: string[]
  edgeLabels: string[]
  vertexPropertyKeys: string[]
  edgePropertyKeys: string[]
}

export const EMPTY_SCHEMA: CompletionSchema = {
  vertexLabels: [],
  edgeLabels: [],
  vertexPropertyKeys: [],
  edgePropertyKeys: [],
}

export function toCompletionSchema(schema: Schema | null): CompletionSchema {
  if (!schema) {
    return EMPTY_SCHEMA
  }
  return {
    vertexLabels: unique(schema.vertexLabels.map((label) => label.label)),
    edgeLabels: unique(schema.edgeLabels.map((label) => label.label)),
    vertexPropertyKeys: unique(schema.vertexPropertyKeys),
    edgePropertyKeys: unique(schema.edgePropertyKeys),
  }
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter((value) => value.length > 0)))
}

export interface CompletionOption {
  label: string
  detail?: string
  info?: string
  boost?: number
}

export type CompletionKind = 'step' | 'label' | 'key' | 'enum' | 'root'

export interface CompletionData {
  from: number
  to: number
  replaceEnd: number
  kind: CompletionKind
  options: CompletionOption[]
}

export interface CompletionEdit {
  from: number
  to: number
  insert: string
  cursor: number
}

function findArgRules(step: StepSpec, argIndex: number): ArgRule[] {
  const rules = step.args ?? []
  const exact = rules.filter((rule) => rule.index === argIndex)
  return exact.length > 0 ? exact : rules.filter((rule) => rule.index === undefined)
}

type SchemaFamily = 'vertex' | 'edge' | 'both'

function resolveFamily(rule: ArgRule, input: TypeInfo): SchemaFamily {
  if (rule.family !== 'auto') {
    return rule.family
  }
  if (input.kind === 'Vertex' || input.kind === 'VertexProperty') {
    return 'vertex'
  }
  if (input.kind === 'Edge' || input.kind === 'Property') {
    return 'edge'
  }
  return 'both'
}

function schemaCandidates(
  kind: 'label' | 'key',
  family: SchemaFamily,
  schema: CompletionSchema,
  input: TypeInfo,
): CompletionOption[] {
  if (kind === 'label' && input.kind === 'VertexProperty') {
    return unique(schema.vertexPropertyKeys).map((value) => ({
      label: value,
      detail: 'vertex property key',
    }))
  }

  const vertex = kind === 'label' ? schema.vertexLabels : schema.vertexPropertyKeys
  const edge = kind === 'label' ? schema.edgeLabels : schema.edgePropertyKeys

  if (family === 'vertex') {
    return unique(vertex).map((value) => ({
      label: value,
      detail: kind === 'label' ? 'vertex label' : 'vertex property',
    }))
  }
  if (family === 'edge') {
    return unique(edge).map((value) => ({
      label: value,
      detail: kind === 'label' ? 'edge label' : 'edge property',
    }))
  }
  return unique([...vertex, ...edge]).map((value) => ({
    label: value,
    detail: kind === 'label' ? 'label' : 'property key',
  }))
}

function isElementType(type: TypeInfo): boolean {
  return (
    type.kind === 'Vertex' ||
    type.kind === 'Edge' ||
    type.kind === 'VertexProperty' ||
    type.kind === 'Property'
  )
}

function elementContextFor(chain: ChainInfo, step: ChainStep, input: TypeInfo): TypeInfo {
  if (isElementType(input)) {
    return input
  }
  const index = chain.steps.indexOf(step)
  for (let i = index - 1; i >= 0; i--) {
    const candidate = chain.steps[i]
    if (isElementType(candidate.input)) {
      return candidate.input
    }
    if (isElementType(candidate.output)) {
      return candidate.output
    }
  }
  return input
}

function syntheticRuleFor(
  step: StepSpec,
  ctx: StringArgContext,
  schema: CompletionSchema,
): ArgRule | null {
  if (step.name === 'has' && ctx.argIndex === 1) {
    const first = ctx.previousStrings[0]
    if (first === undefined) {
      return null
    }
    const family = resolveFamily({ kind: 'label', family: 'auto' }, ctx.input)
    const labels =
      family === 'vertex'
        ? schema.vertexLabels
        : family === 'edge'
          ? schema.edgeLabels
          : [...schema.vertexLabels, ...schema.edgeLabels]
    return labels.includes(first) ? { kind: 'key', family: 'auto' } : null
  }

  if (
    step.name === 'property' &&
    ctx.argIndex === 1 &&
    /^Cardinality\.[A-Za-z_][A-Za-z0-9_]*$/.test(ctx.previousArgTexts[0] ?? '')
  ) {
    return { kind: 'key', family: 'auto' }
  }

  return null
}

function stringCompletion(ctx: StringArgContext, pos: number, schema: CompletionSchema): CompletionData | null {
  const step = stepFor(ctx.chain.root, ctx.step.name, ctx.step.input)
  if (!step || !acceptsInput(step, ctx.step.input)) {
    return null
  }
  const rules = findArgRules(step, ctx.argIndex)
  const synthetic = syntheticRuleFor(step, ctx, schema)
  if (synthetic) {
    rules.push(synthetic)
  }
  if (rules.length === 0) {
    return null
  }
  const familyInput =
    ctx.step.name === 'by' ? elementContextFor(ctx.chain, ctx.step, ctx.input) : ctx.input
  const prefix = ctx.prefix.toLowerCase()
  const combined = new Map<string, CompletionOption>()
  for (const rule of rules) {
    const family = resolveFamily(rule, familyInput)
    for (const option of schemaCandidates(rule.kind, family, schema, familyInput)) {
      if (!combined.has(option.label)) {
        combined.set(option.label, {
          ...option,
          boost: rule.kind === 'key' ? 1 : 0,
        })
      }
    }
  }
  const options = Array.from(combined.values()).filter((option) =>
    option.label.toLowerCase().startsWith(prefix),
  )
  if (options.length === 0) {
    return null
  }
  const kind = rules.some((rule) => rule.kind === 'key') ? 'key' : 'label'
  return {
    from: ctx.prefixStart,
    to: pos,
    replaceEnd: ctx.quoteEnd,
    kind,
    options,
  }
}

function enumCompletion(doc: string, pos: number): CompletionData | null {
  const match = /(?:^|[^\w$.])(P|TextP|Order|T|Column|Cardinality)\.([A-Za-z_$][\w$]*)?$/.exec(
    doc.slice(0, pos),
  )
  if (!match || isInsideStringOrComment(doc, pos)) {
    return null
  }
  const root = match[1]
  const prefix = match[2] ?? ''
  const members = ENUM_ROOTS[root]
  if (!members) {
    return null
  }
  const lowerPrefix = prefix.toLowerCase()
  const options = members
    .filter((member) => member.name.toLowerCase().startsWith(lowerPrefix))
    .map((member) => ({
      label: member.name,
      detail: root,
      info: member.description,
    }))
  if (options.length === 0) {
    return null
  }
  let replaceEnd = pos
  while (replaceEnd < doc.length && /[A-Za-z0-9_$]/.test(doc[replaceEnd])) {
    replaceEnd++
  }
  return {
    from: pos - prefix.length,
    to: pos,
    replaceEnd,
    kind: 'enum',
    options,
  }
}

function methodCompletion(doc: string, pos: number): CompletionData | null {
  const ctx = methodContextAt(doc, pos)
  if (!ctx) {
    return null
  }
  const prefix = ctx.prefix.toLowerCase()
  const steps = stepsForInput(ctx.root, ctx.input).filter((step) =>
    step.name.toLowerCase().startsWith(prefix),
  )
  if (steps.length === 0) {
    return null
  }
  const options = steps
    .map((step) => {
      const output = applyOutput(step.output, ctx.input)
      const boost = isSpecificFor(step, ctx.input) ? 2 : 0
      return {
        label: step.name,
        detail: containsInternalType(output) ? undefined : displayType(output),
        info: `${step.signature}\n${step.description}`,
        boost,
      }
    })
    .sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0) || a.label.localeCompare(b.label))

  return {
    from: ctx.from,
    to: ctx.to,
    replaceEnd: ctx.wordEnd,
    kind: 'step',
    options,
  }
}

function rootCompletion(doc: string, pos: number): CompletionData | null {
  if (isInsideStringOrComment(doc, pos)) {
    return null
  }
  const before = doc.slice(0, pos)
  const wordMatch = /[A-Za-z_$][\w$]*$/.exec(before)
  const word = wordMatch?.[0] ?? ''
  if (word !== '' && word !== '_' && word !== '__') {
    return null
  }
  const from = pos - word.length
  const beforeWord = before.slice(0, from)
  const lastLine = beforeWord.slice(beforeWord.lastIndexOf('\n') + 1).trim()
  const atStart =
    lastLine === '' || /[;{},(=+\-*<>!&|?:]$/.test(beforeWord.trimEnd())
  if (!atStart) {
    return null
  }

  const roots = [
    { label: 'g', detail: 'traversal source', info: 'Start a graph traversal.' },
    { label: '__', detail: 'anonymous traversal', info: 'Start an anonymous traversal.' },
  ].filter((root) => root.label.startsWith(word))

  if (roots.length === 0) {
    return null
  }
  let replaceEnd = pos
  while (replaceEnd < doc.length && /[A-Za-z0-9_$]/.test(doc[replaceEnd])) {
    replaceEnd++
  }
  return { from, to: pos, replaceEnd, kind: 'root', options: roots }
}

export function completionsAt(doc: string, pos: number, schema: CompletionSchema): CompletionData | null {
  const stringCtx = stringArgContextAt(doc, pos)
  if (stringCtx) {
    return stringCompletion(stringCtx, pos, schema)
  }

  const enumResult = enumCompletion(doc, pos)
  if (enumResult) {
    return enumResult
  }

  const methodResult = methodCompletion(doc, pos)
  if (methodResult) {
    return methodResult
  }

  return rootCompletion(doc, pos)
}

export function completionEdit(
  doc: string,
  data: CompletionData,
  label: string,
  from: number,
  to: number,
): CompletionEdit {
  const end = Math.max(to, data.replaceEnd)
  if (data.kind === 'step') {
    const hasParen = /^\s*\(/.test(doc.slice(end, end + 8))
    const insert = hasParen ? label : `${label}()`
    const cursor = hasParen ? from + label.length : from + label.length + 1
    return { from, to: end, insert, cursor }
  }
  return { from, to: end, insert: label, cursor: from + label.length }
}

export function gremlinCompletionSource(getSchema: () => Schema | null): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const doc = context.state.doc.toString()
    const data = completionsAt(doc, context.pos, toCompletionSchema(getSchema()))
    if (!data || data.options.length === 0) {
      return null
    }

    const options: Completion[] = data.options.map((option) => {
      const completion: Completion = {
        label: option.label,
        detail: option.detail,
        info: option.info,
        boost: option.boost,
        apply: (view, picked, from, to) => {
          const edit = completionEdit(
            view.state.doc.toString(),
            data,
            picked.label,
            from,
            to,
          )
          view.dispatch({
            changes: { from: edit.from, to: edit.to, insert: edit.insert },
            selection: { anchor: edit.cursor },
            annotations: pickedCompletion.of(picked),
          })
        },
      }
      if (data.kind === 'step') {
        completion.type = 'method'
      } else if (data.kind === 'enum') {
        completion.type = 'enum'
      } else if (data.kind === 'label' || data.kind === 'key') {
        completion.type = 'property'
      } else {
        completion.type = 'variable'
      }
      return completion
    })

    return { from: data.from, to: data.to, options }
  }
}

export const gremlinAutocompletion = (getSchema: () => Schema | null) =>
  autocompletion({ override: [gremlinCompletionSource(getSchema)] })
