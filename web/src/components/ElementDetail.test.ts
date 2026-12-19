import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ElementDetail from './ElementDetail.vue'
import type { EdgeWithNeighbor, ElementDetail as ElementDetailData, Scalar, Value, Vertex } from '../api/types'

function s(kind: Scalar['kind'], value: unknown): Value {
  return { type: 'scalar', scalar: { kind, value } }
}

const alice: Vertex = {
  id: { type: 'string', value: 'alice' },
  label: 'gvperson',
  props: {
    name: [s('string', 'Alice')],
    tags: [s('string', 'alpha'), s('string', 'beta')],
  },
}

const bob: Vertex = {
  id: { type: 'string', value: 'bob' },
  label: 'gvperson',
  props: { name: [s('string', 'Bob')] },
}

const outEdge: EdgeWithNeighbor = {
  edge: {
    id: { type: 'string', value: 'k1' },
    label: 'gvknows',
    outV: alice.id,
    inV: bob.id,
  },
  other: bob,
  dir: 'out',
}

const detail: ElementDetailData = {
  kind: 'vertex',
  vertex: { vertex: alice, outEdges: [outEdge], inEdges: [] },
}

describe('ElementDetail', () => {
  it('renders every value of a multi-valued property', () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    const text = wrapper.text()
    expect(text).toContain('Alice')
    expect(text).toContain('alpha')
    expect(text).toContain('beta')
  })

  it('clicking a neighbor chip emits navigate with the neighbor id', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    const bobButton = wrapper.findAll('button').find((b) => b.text().includes('Bob'))
    expect(bobButton).toBeDefined()
    await bobButton!.trigger('click')
    const emitted = wrapper.emitted('navigate')
    expect(emitted).toBeDefined()
    expect(emitted![0]).toEqual([{ kind: 'vertex', id: bob.id }])
  })

  it('shows an empty state when there is no detail', () => {
    const wrapper = mount(ElementDetail, { props: { detail: null, loading: false } })
    expect(wrapper.text()).toContain('Select an element')
  })

  it('renders long multiline string properties as a block with preserved newlines', () => {
    const noteDetail: ElementDetailData = {
      kind: 'vertex',
      vertex: {
        vertex: {
          id: { type: 'string', value: 'note-1' },
          label: 'gvnote',
          props: {
            body: [s('string', 'line one\nline two\nline three\nline four')],
          },
        },
        outEdges: [],
        inEdges: [],
      },
    }
    const wrapper = mount(ElementDetail, { props: { detail: noteDetail, loading: false } })
    const block = wrapper.find('.string-block.detail')
    expect(block.exists()).toBe(true)
    expect(block.text()).toContain('line one')
    expect(block.text()).toContain('line four')
  })
})
