import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import QueryResultTable from './QueryResultTable.vue'
import type { Scalar, Value } from '../api/types'

const s = (kind: Scalar['kind'], value: unknown): Value => ({ type: 'scalar', scalar: { kind, value } })
const alice: Value = { type: 'vertex', id: { type: 'long', value: '7' }, label: 'gvtyped', props: { name: [s('string', 'Int Vertex')] } }
const bob: Value = { type: 'vertex', id: { type: 'string', value: 'bob' }, label: 'gvperson', props: { name: [s('string', 'Bob')] } }
const k1: Value = {
  type: 'edge', id: { type: 'string', value: 'k1' }, label: 'gvknows',
  outV: { type: 'string', value: 'alice' }, inV: { type: 'string', value: 'bob' },
}

describe('QueryResultTable', () => {
  it('renders flattened columns and selects a vertex row with its typed id', async () => {
    const wrapper = mount(QueryResultTable, { props: { results: [alice, bob], selectedKey: null } })
    expect(wrapper.find('thead').text()).toContain('id')
    expect(wrapper.find('thead').text()).toContain('name')
    await wrapper.findAll('tbody tr')[0].trigger('click')
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual({
      kind: 'vertex', id: { type: 'long', value: '7' }, label: 'gvtyped',
    })
  })

  it('selects edge rows as edges', async () => {
    const wrapper = mount(QueryResultTable, { props: { results: [k1], selectedKey: null } })
    await wrapper.find('tbody tr').trigger('click')
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual({
      kind: 'edge', id: { type: 'string', value: 'k1' }, label: 'gvknows',
    })
  })

  it('does not emit select for scalar rows', async () => {
    const wrapper = mount(QueryResultTable, { props: { results: [s('long', '3')], selectedKey: null } })
    await wrapper.find('tbody tr').trigger('click')
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('highlights the selected element row', () => {
    const wrapper = mount(QueryResultTable, { props: { results: [alice, bob], selectedKey: 'string:bob' } })
    const rows = wrapper.findAll('tbody tr')
    expect(rows[0].classes()).not.toContain('selected')
    expect(rows[1].classes()).toContain('selected')
  })

  it('emits select from nested vertex chips in map cells', async () => {
    const mapResult: Value = { type: 'map', entries: [{ key: s('string', 'v'), value: bob }] }
    const wrapper = mount(QueryResultTable, { props: { results: [mapResult], selectedKey: null } })
    await wrapper.find('tbody tr button').trigger('click')
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual({ kind: 'vertex', id: bob.id })
  })

  it('clicking a vertex chip inside a selectable row emits a single select', async () => {
    const wrapper = mount(QueryResultTable, {
      props: { results: [alice, s('long', '3')], selectedKey: null },
    })
    await wrapper.find('tbody tr button').trigger('click')
    expect(wrapper.emitted('select')).toHaveLength(1)
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual({ kind: 'vertex', id: alice.id })
  })
})
