import type { Schema } from './api/types'

export type QueryChip = { label: string; script: string }

export function escapeGremlinString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export function labelScript(source: string, kind: 'vertex' | 'edge', label: string): string {
  const src = source || 'g'
  const step = kind === 'vertex' ? 'V()' : 'E()'
  return `${src}.${step}.hasLabel('${escapeGremlinString(label)}')`
}

export function landingChips(source: string, schema: Schema | null): QueryChip[] {
  const src = source || 'g'
  const chips: QueryChip[] = [
    { label: 'Sample vertices', script: `${src}.V().limit(25)` },
    { label: 'Sample edges', script: `${src}.E().limit(50)` },
  ]
  for (const { label } of schema?.vertexLabels.slice(0, 2) ?? []) {
    chips.push({
      label,
      script: `${src}.V().hasLabel('${escapeGremlinString(label)}').limit(25)`,
    })
  }
  chips.push({ label: 'Count vertices', script: `${src}.V().count()` })
  return chips
}
