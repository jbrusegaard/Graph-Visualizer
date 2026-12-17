import { ANY, OBJECT, SOURCE, STRING, UNKNOWN, displayType, mapOf } from './types'
import type { TypeInfo } from './types'
import { inferStepFor } from './steps'

type TokenType = 'ident' | 'number' | 'string' | 'punct'

interface Token {
  type: TokenType
  value: string
  start: number
  end: number
  innerStart?: number
  innerEnd?: number
  closed?: boolean
}

export interface ChainStep {
  name: string
  dotStart: number | null
  start: number
  end: number
  callStart: number | null
  callEnd: number | null
  input: TypeInfo
  output: TypeInfo
  complete: boolean
}

export interface ChainPending {
  kind: 'dot' | 'name'
  start: number
  end: number
  name?: string
}

export interface ChainInfo {
  root: 'g' | '__'
  start: number
  end: number
  steps: ChainStep[]
  tailInput: TypeInfo
  output: TypeInfo
  complete: boolean
  pending?: ChainPending
}

export interface MethodContext {
  root: 'g' | '__'
  input: TypeInfo
  from: number
  to: number
  wordEnd: number
  prefix: string
  chain: ChainInfo
}

export interface StringArgContext {
  chain: ChainInfo
  step: ChainStep
  argIndex: number
  quoteStart: number
  quoteEnd: number
  prefixStart: number
  prefix: string
  input: TypeInfo
  previousStrings: string[]
  previousArgTexts: string[]
}

interface CommentRange {
  start: number
  end: number
  line: boolean
  closed: boolean
}

interface ParsedDocument {
  tokens: Token[]
  parens: Map<number, number>
  chains: ChainInfo[]
  comments: CommentRange[]
}

function tokenize(doc: string): { tokens: Token[]; comments: CommentRange[] } {
  const tokens: Token[] = []
  const comments: CommentRange[] = []
  let i = 0

  while (i < doc.length) {
    const ch = doc[i]

    if (/\s/.test(ch)) {
      i++
      continue
    }

    if (ch === '/' && doc[i + 1] === '/') {
      const start = i
      i += 2
      while (i < doc.length && doc[i] !== '\n') {
        i++
      }
      comments.push({ start, end: i, line: true, closed: i < doc.length })
      continue
    }

    if (ch === '/' && doc[i + 1] === '*') {
      const start = i
      i += 2
      let closed = false
      while (i < doc.length) {
        if (doc[i] === '*' && doc[i + 1] === '/') {
          i += 2
          closed = true
          break
        }
        i++
      }
      comments.push({ start, end: i, line: false, closed })
      continue
    }

    if (ch === "'" || ch === '"') {
      const quote = ch
      const triple = doc.slice(i, i + 3) === quote.repeat(3)
      const quoteLen = triple ? 3 : 1
      const start = i
      i += quoteLen
      const innerStart = i
      let closed = false

      while (i < doc.length) {
        if (doc[i] === '\\') {
          i = Math.min(doc.length, i + 2)
          continue
        }
        if (triple) {
          if (doc.slice(i, i + 3) === quote.repeat(3)) {
            closed = true
            i += 3
            break
          }
          i++
        } else {
          if (doc[i] === quote) {
            closed = true
            i++
            break
          }
          i++
        }
      }

      const innerEnd = closed ? i - quoteLen : doc.length
      tokens.push({
        type: 'string',
        value: doc.slice(start, i),
        start,
        end: i,
        innerStart,
        innerEnd,
        closed,
      })
      continue
    }

    if (/[A-Za-z_$]/.test(ch)) {
      const start = i
      i++
      while (i < doc.length && /[A-Za-z0-9_$]/.test(doc[i])) {
        i++
      }
      tokens.push({ type: 'ident', value: doc.slice(start, i), start, end: i })
      continue
    }

    if (/[0-9]/.test(ch)) {
      const start = i
      i++
      while (i < doc.length && /[0-9.]/.test(doc[i])) {
        i++
      }
      tokens.push({ type: 'number', value: doc.slice(start, i), start, end: i })
      continue
    }

    tokens.push({ type: 'punct', value: ch, start: i, end: i + 1 })
    i++
  }

  return { tokens, comments }
}

function matchParens(tokens: Token[]): Map<number, number> {
  const stack: number[] = []
  const matches = new Map<number, number>()

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type !== 'punct') {
      continue
    }
    if (token.value === '(') {
      stack.push(i)
    } else if (token.value === ')') {
      const open = stack.pop()
      if (open !== undefined) {
        matches.set(open, i)
      }
    }
  }

  return matches
}

const NESTED_OUTPUT_STEPS = new Set([
  'map',
  'flatMap',
  'local',
  'union',
  'optional',
  'coalesce',
  'choose',
  'branch',
  'repeat',
])

function nestedChainOutputs(
  doc: string,
  tokens: Token[],
  parens: Map<number, number>,
  openIndex: number,
  closeIndex: number,
): TypeInfo[] {
  const outputs: TypeInfo[] = []
  let i = openIndex + 1

  while (i < closeIndex) {
    const token = tokens[i]
    if (token.type === 'ident' && (token.value === 'g' || token.value === '__')) {
      const previous = tokens[i - 1]
      if (!(previous && previous.type === 'punct' && previous.value === '.')) {
        const chain = parseChain(doc, tokens, parens, i)
        outputs.push(chain.complete ? chain.output : UNKNOWN)
        let next = i + 1
        while (next < closeIndex && tokens[next].start < chain.end) {
          next++
        }
        i = next
        continue
      }
    }
    i++
  }

  return outputs
}

function countArgs(tokens: Token[], openIndex: number, closeIndex: number): number {
  if (closeIndex === openIndex + 1) {
    return 0
  }
  let count = 1
  let depth = 0
  for (let i = openIndex + 1; i < closeIndex; i++) {
    const token = tokens[i]
    if (token.type !== 'punct') {
      continue
    }
    if (token.value === '(') {
      depth++
    } else if (token.value === ')') {
      depth = Math.max(0, depth - 1)
    } else if (token.value === ',' && depth === 0) {
      count++
    }
  }
  return count
}

function directStringArgs(
  doc: string,
  tokens: Token[],
  openIndex: number,
  closeIndex: number,
): string[] {
  const values: string[] = []
  let depth = 0
  for (let i = openIndex + 1; i < closeIndex; i++) {
    const token = tokens[i]
    if (token.type === 'punct') {
      if (token.value === '(') {
        depth++
      } else if (token.value === ')') {
        depth = Math.max(0, depth - 1)
      }
      continue
    }
    if (
      depth === 0 &&
      token.type === 'string' &&
      token.innerStart !== undefined &&
      token.innerEnd !== undefined
    ) {
      values.push(doc.slice(token.innerStart, token.innerEnd))
    }
  }
  return values
}

function inferStepWithNested(
  doc: string,
  tokens: Token[],
  parens: Map<number, number>,
  root: 'g' | '__',
  name: string,
  input: TypeInfo,
  openIndex: number,
  closeIndex: number,
  argCount: number,
): TypeInfo {
  if (!NESTED_OUTPUT_STEPS.has(name)) {
    return inferStepFor(root, name, input, argCount)
  }

  const outputs = nestedChainOutputs(doc, tokens, parens, openIndex, closeIndex)
  if (outputs.length === 0) {
    return inferStepFor(root, name, input, argCount)
  }
  const first = displayType(outputs[0])
  if (outputs.every((output) => displayType(output) === first)) {
    return outputs[0]
  }
  return UNKNOWN
}

function parseChain(
  doc: string,
  tokens: Token[],
  parens: Map<number, number>,
  startIndex: number,
): ChainInfo {
  const rootToken = tokens[startIndex]
  const root = rootToken.value as 'g' | '__'
  let input: TypeInfo = root === 'g' ? SOURCE : ANY
  let tailInput = input
  const steps: ChainStep[] = []
  const labels = new Map<string, TypeInfo>()
  let end = rootToken.end
  let complete = true
  let pending: ChainPending | undefined
  let i = startIndex + 1

  while (i < tokens.length) {
    const dot = tokens[i]
    if (dot.type !== 'punct' || dot.value !== '.') {
      break
    }

    i++
    if (i >= tokens.length) {
      pending = { kind: 'dot', start: dot.start, end: dot.end }
      end = dot.end
      complete = false
      break
    }

    const nameToken = tokens[i]
    if (nameToken.type !== 'ident') {
      pending = { kind: 'dot', start: dot.start, end: dot.end }
      end = dot.end
      complete = false
      break
    }

    const name = nameToken.value
    i++
    const next = tokens[i]
    const stepInput = input

    if (next && next.type === 'punct' && next.value === '(') {
      const closeIndex = parens.get(i)
      const callEnd = closeIndex !== undefined ? tokens[closeIndex].end : doc.length
      const completeCall = closeIndex !== undefined
      const argCount = completeCall ? countArgs(tokens, i, closeIndex) : 0
      let stepOutput: TypeInfo
      if (completeCall && name === 'select') {
        if (argCount > 1) {
          stepOutput = mapOf(STRING, OBJECT)
        } else if (argCount === 1) {
          const selected = directStringArgs(doc, tokens, i, closeIndex)[0]
          stepOutput = (selected !== undefined ? labels.get(selected) : undefined) ?? OBJECT
        } else {
          stepOutput = OBJECT
        }
      } else {
        stepOutput = completeCall
          ? inferStepWithNested(doc, tokens, parens, root, name, stepInput, i, closeIndex, argCount)
          : inferStepFor(root, name, stepInput)
      }

      steps.push({
        name,
        dotStart: dot.start,
        start: nameToken.start,
        end: nameToken.end,
        callStart: next.start,
        callEnd,
        input: stepInput,
        output: stepOutput,
        complete: completeCall,
      })

      input = stepOutput
      tailInput = stepOutput
      end = callEnd

      if (completeCall && name === 'as') {
        for (const label of directStringArgs(doc, tokens, i, closeIndex)) {
          labels.set(label, stepInput)
        }
      }

      if (!completeCall) {
        complete = false
        i = tokens.length
        break
      }

      i = closeIndex + 1
      continue
    }

    steps.push({
      name,
      dotStart: dot.start,
      start: nameToken.start,
      end: nameToken.end,
      callStart: null,
      callEnd: null,
      input: stepInput,
      output: UNKNOWN,
      complete: false,
    })
    tailInput = stepInput
    pending = { kind: 'name', start: nameToken.start, end: nameToken.end, name }
    end = nameToken.end
    complete = false
    break
  }

  return {
    root,
    start: rootToken.start,
    end,
    steps,
    tailInput,
    output: complete ? tailInput : UNKNOWN,
    complete,
    pending,
  }
}

function parseDocument(doc: string): ParsedDocument {
  const { tokens, comments } = tokenize(doc)
  const parens = matchParens(tokens)
  const chains: ChainInfo[] = []

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type !== 'ident' || (token.value !== 'g' && token.value !== '__')) {
      continue
    }
    const previous = tokens[i - 1]
    if (previous && previous.type === 'punct' && previous.value === '.') {
      continue
    }
    chains.push(parseChain(doc, tokens, parens, i))
  }

  return { tokens, parens, chains, comments }
}

export function findChainAt(doc: string, pos: number): ChainInfo | null {
  const { chains } = parseDocument(doc)
  let best: ChainInfo | null = null

  for (const chain of chains) {
    if (pos < chain.start || pos > chain.end) {
      continue
    }
    if (!best || chain.end - chain.start < best.end - best.start) {
      best = chain
    }
  }

  return best
}

function tokenAt(tokens: Token[], pos: number): number {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.start < pos && pos <= token.end) {
      return i
    }
    if (token.start >= pos) {
      break
    }
  }
  return -1
}

function tokenBefore(tokens: Token[], pos: number): number {
  let index = -1
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].end <= pos) {
      index = i
    } else {
      break
    }
  }
  return index
}

function findStepChain(
  chains: ChainInfo[],
  predicate: (chain: ChainInfo) => ChainStep | undefined,
): { chain: ChainInfo; step: ChainStep } | null {
  for (const chain of chains) {
    const step = predicate(chain)
    if (step) {
      return { chain, step }
    }
  }
  return null
}

export function methodContextAt(doc: string, pos: number): MethodContext | null {
  const { tokens, chains } = parseDocument(doc)
  const index = tokenAt(tokens, pos)

  if (index >= 0) {
    const token = tokens[index]
    const previous = tokens[index - 1]
    if (
      token.type === 'ident' &&
      previous &&
      previous.type === 'punct' &&
      previous.value === '.'
    ) {
      const found = findStepChain(chains, (chain) =>
        chain.steps.find((step) => step.start === token.start && step.dotStart === previous.start),
      )
      if (found) {
        return {
          root: found.chain.root,
          input: found.step.input,
          from: token.start,
          to: pos,
          wordEnd: token.end,
          prefix: doc.slice(token.start, pos),
          chain: found.chain,
        }
      }
    }
  }

  const previousIndex = tokenBefore(tokens, pos)
  if (previousIndex >= 0) {
    const previous = tokens[previousIndex]
    if (previous.type === 'punct' && previous.value === '.') {
      const between = doc.slice(previous.end, pos)
      if (!/^\s*$/.test(between)) {
        return null
      }
      const found = findStepChain(chains, (chain) =>
        chain.steps.find((step) => step.dotStart === previous.start),
      )
      if (found) {
        return {
          root: found.chain.root,
          input: found.step.input,
          from: pos,
          to: pos,
          wordEnd: pos,
          prefix: '',
          chain: found.chain,
        }
      }
      for (const chain of chains) {
        if (chain.pending?.kind === 'dot' && chain.pending.start === previous.start) {
          return {
            root: chain.root,
            input: chain.tailInput,
            from: pos,
            to: pos,
            wordEnd: pos,
            prefix: '',
            chain,
          }
        }
      }
    }
  }

  return null
}

function stringTokenAt(tokens: Token[], pos: number): number {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (
      token.type === 'string' &&
      token.innerStart !== undefined &&
      token.innerEnd !== undefined &&
      token.innerStart <= pos &&
      pos <= token.innerEnd
    ) {
      return i
    }
  }
  return -1
}

export function stringArgContextAt(doc: string, pos: number): StringArgContext | null {
  const { tokens, chains } = parseDocument(doc)
  const stringIndex = stringTokenAt(tokens, pos)
  if (stringIndex < 0) {
    return null
  }

  const stack: number[] = []
  for (let i = 0; i < stringIndex; i++) {
    const token = tokens[i]
    if (token.type !== 'punct') {
      continue
    }
    if (token.value === '(') {
      stack.push(i)
    } else if (token.value === ')') {
      stack.pop()
    }
  }

  const openIndex = stack[stack.length - 1]
  if (openIndex === undefined) {
    return null
  }

  const openToken = tokens[openIndex]
  const callee = tokens[openIndex - 1]
  if (!callee || callee.type !== 'ident') {
    return null
  }

  const stringToken = tokens[stringIndex]
  const found = findStepChain(chains, (chain) =>
    chain.steps.find(
      (step) =>
        step.callStart === openToken.start &&
        step.start <= stringToken.start &&
        stringToken.end <= (step.callEnd ?? doc.length),
    ),
  )
  if (!found) {
    return null
  }

  let argIndex = 0
  let depth = 0
  let argStart = openToken.end
  const previousStrings: string[] = []
  const previousArgTexts: string[] = []
  for (let i = openIndex + 1; i < stringIndex; i++) {
    const token = tokens[i]
    if (token.type === 'punct') {
      if (token.value === '(') {
        depth++
      } else if (token.value === ')') {
        depth = Math.max(0, depth - 1)
      } else if (token.value === ',' && depth === 0) {
        argIndex++
        previousArgTexts.push(doc.slice(argStart, token.start).trim())
        argStart = token.end
      }
      continue
    }
    if (
      depth === 0 &&
      token.type === 'string' &&
      token.innerStart !== undefined &&
      token.innerEnd !== undefined
    ) {
      previousStrings.push(doc.slice(token.innerStart, token.innerEnd))
    }
  }

  const prefixStart = stringToken.innerStart!
  return {
    chain: found.chain,
    step: found.step,
    argIndex,
    quoteStart: stringToken.start,
    quoteEnd: stringToken.innerEnd!,
    prefixStart,
    prefix: doc.slice(prefixStart, pos),
    input: found.step.input,
    previousStrings,
    previousArgTexts,
  }
}

export function isInsideString(doc: string, pos: number): boolean {
  const { tokens } = parseDocument(doc)
  return stringTokenAt(tokens, pos) >= 0
}

function isInsideComment(comments: CommentRange[], pos: number): boolean {
  return comments.some((comment) => {
    if (pos < comment.start) {
      return false
    }
    if (comment.line) {
      return pos <= comment.end
    }
    return comment.closed ? pos < comment.end : pos <= comment.end
  })
}

export function isInsideStringOrComment(doc: string, pos: number): boolean {
  const { tokens, comments } = parseDocument(doc)
  return stringTokenAt(tokens, pos) >= 0 || isInsideComment(comments, pos)
}
