import { describe, expect, it } from 'vitest'
import type { Edge, Vertex } from './api/types'
import { labelColor } from './colors'
import { buildGraphElements, graphLabel, graphLabelCounts, visibleGraphNodes } from './graphModel'

function scalar(value: string) {
  return [{ type: 'scalar' as const, scalar: { kind: 'string' as const, value } }]
}

const alice: Vertex = {
  id: { type: 'string', value: 'alice' },
  label: 'person',
  props: { name: scalar('Alice') },
}
const bob: Vertex = {
  id: { type: 'string', value: 'bob' },
  label: 'project',
  props: { title: scalar('Borealis') },
}
const edge: Edge = {
  id: { type: 'string', value: 'k1' },
  label: 'knows',
  outV: alice.id,
  inV: bob.id,
}

describe('graphModel', () => {
  it('flattens whitespace and truncates labels to 32 characters', () => {
    expect(graphLabel('  Alice\n Smith  ')).toBe('Alice Smith')
    expect(graphLabel('x'.repeat(40))).toBe(`${'x'.repeat(31)}…`)
  })

  it('caps visible nodes at 500', () => {
    const nodes = Array.from({ length: 502 }, (_, index) => ({
      ...alice,
      id: { type: 'string' as const, value: `n${index}` },
    }))
    const visible = visibleGraphNodes(nodes)
    expect(visible).toHaveLength(500)
    expect(visible[0].id.value).toBe('n0')
    expect(visible[499].id.value).toBe('n499')
  })

  it('builds labeled vertex and edge elements with stable colors', () => {
    expect(buildGraphElements([alice, bob], [edge])).toEqual([
      {
        id: 'string:alice',
        label: 'Alice',
        color: labelColor('person'),
        kind: 'vertex',
      },
      {
        id: 'string:bob',
        label: 'Borealis',
        color: labelColor('project'),
        kind: 'vertex',
      },
      {
        id: 'edge:string:k1',
        label: 'knows',
        color: labelColor('person'),
        source: 'string:alice',
        target: 'string:bob',
      },
    ])
  })

  it('filters edges whose endpoints are outside the visible graph', () => {
    const nodes = Array.from({ length: 502 }, (_, index) => ({
      ...alice,
      id: { type: 'string' as const, value: `n${index}` },
    }))
    const visibleEdge: Edge = {
      ...edge,
      id: { type: 'string', value: 'visible' },
      outV: nodes[0].id,
      inV: nodes[1].id,
    }
    const clippedEdge: Edge = {
      ...edge,
      id: { type: 'string', value: 'clipped' },
      outV: nodes[0].id,
      inV: nodes[501].id,
    }
    const elements = buildGraphElements(nodes, [visibleEdge, clippedEdge])
    expect(elements.filter((element) => element.source)).toHaveLength(1)
    expect(elements.find((element) => element.id === 'edge:string:visible')).toBeDefined()
    expect(elements.find((element) => element.id === 'edge:string:clipped')).toBeUndefined()
  })

  it('counts visible labels in sorted order with their colors', () => {
    expect(graphLabelCounts([bob, alice, { ...alice, id: { type: 'string', value: 'carol' } }])).toEqual([
      { label: 'person', count: 2, color: labelColor('person') },
      { label: 'project', count: 1, color: labelColor('project') },
    ])
  })

  it('uses the validated dark palette throughout the graph model', () => {
    expect(buildGraphElements([alice], [], 'dark')[0].color).toBe('#d28e05')
    expect(graphLabelCounts([alice], 'dark')[0].color).toBe('#d28e05')
  })
})
