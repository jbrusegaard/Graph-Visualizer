import { describe, expect, it } from 'vitest'
import type { Edge, ElementDetail, Scalar, Value, Vertex } from './api/types'
import { patchElementValue } from './elementPatch'

const s = (kind: Scalar['kind'], value: unknown): Value => ({
  type: 'scalar',
  scalar: { kind, value },
})
const alice: Vertex = {
  id: { type: 'string', value: 'alice' },
  label: 'gvperson',
  props: { name: [s('string', 'Alice')] },
}
const bob: Vertex = {
  id: { type: 'string', value: 'bob' },
  label: 'gvperson',
  props: { name: [s('string', 'Bob')] },
}
const k1: Edge = {
  id: { type: 'string', value: 'k1' },
  label: 'gvknows',
  outV: alice.id,
  inV: bob.id,
  props: { weight: [s('double', 0.5)] },
}
const toVertexValue = (v: Vertex): Value => ({
  type: 'vertex',
  id: v.id,
  label: v.label,
  props: v.props,
})
const toEdgeValue = (e: Edge): Value => ({
  type: 'edge',
  id: e.id,
  label: e.label,
  outV: e.outV,
  inV: e.inV,
  props: e.props,
})

const updatedAlice: Vertex = {
  ...alice,
  label: 'gvperson_updated',
  props: { name: [s('string', 'Alicia')] },
}
const vertexDetail: ElementDetail = {
  kind: 'vertex',
  vertex: { vertex: updatedAlice, outEdges: [], inEdges: [] },
}
const updatedEdge: Edge = {
  ...k1,
  label: 'gvknows_updated',
  props: { weight: [s('double', 2.5)] },
}
const edgeDetail: ElementDetail = {
  kind: 'edge',
  edge: { edge: updatedEdge, outV: updatedAlice, inV: bob },
}

describe('patchElementValue', () => {
  it('refreshes a matching top-level vertex and leaves its input untouched', () => {
    const original = toVertexValue(alice)
    const patched = patchElementValue(original, vertexDetail)
    expect(patched).toEqual({
      ...original,
      label: 'gvperson_updated',
      props: updatedAlice.props,
    })
    expect(original.label).toBe('gvperson')
    expect(original.props?.name[0].scalar?.value).toBe('Alice')
  })

  it('refreshes a matching top-level edge', () => {
    const patched = patchElementValue(toEdgeValue(k1), edgeDetail)
    expect(patched).toEqual({ ...toEdgeValue(k1), label: 'gvknows_updated', props: updatedEdge.props })
  })

  it('patches vertices and edges nested in maps, lists, and paths', () => {
    const nested: Value = {
      type: 'map',
      entries: [
        { key: s('string', 'vertex'), value: toVertexValue(alice) },
        {
          key: s('string', 'items'),
          value: {
            type: 'list',
            items: [
              toVertexValue(bob),
              {
                type: 'path',
                items: [toVertexValue(alice), toEdgeValue(k1)],
                labels: [['a'], ['b']],
              },
            ],
          },
        },
      ],
    }
    const patchedVertex = patchElementValue(nested, vertexDetail)
    expect(patchedVertex.entries?.[0].value.props?.name[0].scalar?.value).toBe('Alicia')
    expect(patchedVertex.entries?.[1].value.items?.[0].props?.name[0].scalar?.value).toBe('Bob')
    expect(
      patchedVertex.entries?.[1].value.items?.[1].items?.[0].props?.name[0].scalar?.value,
    ).toBe('Alicia')
    expect(
      patchedVertex.entries?.[1].value.items?.[1].items?.[1].props?.weight[0].scalar?.value,
    ).toBe(0.5)

    const patchedEdge = patchElementValue(nested, edgeDetail)
    expect(patchedEdge.entries?.[1].value.items?.[1].items?.[1].props?.weight[0].scalar?.value).toBe(2.5)
    expect(patchedEdge.entries?.[1].value.items?.[1].items?.[1].label).toBe('gvknows_updated')
  })

  it('leaves non-matching elements, scalars, and property values intact', () => {
    const bobValue = toVertexValue(bob)
    const scalar = s('string', 'unchanged')
    const property: Value = { type: 'property', key: 'name', propValue: scalar }
    expect(patchElementValue(bobValue, vertexDetail)).toBe(bobValue)
    expect(patchElementValue(scalar, vertexDetail)).toBe(scalar)
    expect(patchElementValue(property, vertexDetail)).toBe(property)
  })
})
