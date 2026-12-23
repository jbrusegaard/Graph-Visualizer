import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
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

  it('edits a single string property and emits a typed update', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    expect((wrapper.get('select[aria-label="name type"]').element as HTMLSelectElement).value).toBe('string')
    await wrapper.get('textarea[aria-label="name value"]').setValue('Alicia')
    await wrapper.get('form.prop-editor').trigger('submit')
    expect(wrapper.emitted('update-property')).toEqual([
      [
        {
          kind: 'vertex',
          id: alice.id,
          key: 'name',
          cardinality: 'single',
          values: [{ kind: 'string', value: 'Alicia' }],
        },
      ],
    ])
  })

  it('renders the editor as one inline edit line with a trailing type pill and compact actions', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    const line = wrapper.get('.edit-line')
    expect(line.find('textarea[aria-label="name value"]').exists()).toBe(true)
    const typeTag = line.get('.type-tag')
    expect(typeTag.find('select[aria-label="name type"]').exists()).toBe(true)
    expect(line.element.lastElementChild).toBe(typeTag.element)
    expect(wrapper.find('.editor-card').exists()).toBe(false)
    const actions = wrapper.get('.inline-actions')
    expect(actions.get('.cancel-link').text()).toBe('Cancel')
    expect(actions.get('.save-pill').text()).toBe('Save')
  })

  it('focuses the value input when editing starts', async () => {
    const wrapper = mount(ElementDetail, {
      attachTo: document.body,
      props: { detail, loading: false },
    })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('textarea[aria-label="name value"]').element)
    wrapper.unmount()
  })

  it('shows format hints and examples for constrained property types', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    expect(wrapper.find('.edit-hint').exists()).toBe(false)
    expect(wrapper.get('textarea[aria-label="name value"]').attributes('placeholder')).toBe('Enter text')

    await wrapper.get('select[aria-label="name type"]').setValue('integer')
    expect(wrapper.get('.edit-hint').text()).toBe('Whole number, e.g. 42')
    expect(wrapper.get('input[aria-label="name value"]').attributes('placeholder')).toBe('42')

    await wrapper.get('select[aria-label="name type"]').setValue('decimal')
    expect(wrapper.get('.edit-hint').text()).toBe('Decimal number, e.g. 3.14')

    await wrapper.get('select[aria-label="name type"]').setValue('date')
    expect(wrapper.get('.edit-hint').text()).toBe('RFC 3339 date-time, e.g. 2025-04-04T00:00:00Z')
    expect(wrapper.get('input[aria-label="name value"]').attributes('placeholder')).toBe('2025-04-04T00:00:00Z')
    expect(wrapper.findAll('.suggestion-chip').map((b) => b.text())).toEqual(['Use today', 'Use now'])

    await wrapper.get('select[aria-label="name type"]').setValue('uuid')
    expect(wrapper.get('.edit-hint').text()).toBe('UUID, e.g. 550e8400-e29b-41d4-a716-446655440000')
    expect(wrapper.findAll('.suggestion-chip').map((b) => b.text())).toEqual(['Generate'])

    await wrapper.get('select[aria-label="name type"]').setValue('boolean')
    expect(wrapper.find('.edit-hint').exists()).toBe(false)
    expect(wrapper.find('.suggestion-chip').exists()).toBe(false)
  })

  it('fills a date from suggestions and submits it as RFC 3339', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-04T12:34:56.000Z'))
    try {
      const dateDetail: ElementDetailData = {
        kind: 'vertex',
        vertex: {
          vertex: { ...alice, props: { when: [s('date', '2026-01-02T03:04:05Z')] } },
          outEdges: [],
          inEdges: [],
        },
      }
      const wrapper = mount(ElementDetail, { props: { detail: dateDetail, loading: false } })
      await wrapper.get('button[aria-label="Edit when"]').trigger('click')
      const today = wrapper.findAll('.suggestion-chip').find((b) => b.text() === 'Use today')!
      await today.trigger('click')
      expect((wrapper.get('input[aria-label="when value"]').element as HTMLInputElement).value).toMatch(
        /^2026-04-04T00:00:00[+-]\d{2}:\d{2}$/,
      )

      const now = wrapper.findAll('.suggestion-chip').find((b) => b.text() === 'Use now')!
      await now.trigger('click')
      expect((wrapper.get('input[aria-label="when value"]').element as HTMLInputElement).value).toBe(
        '2026-04-04T12:34:56Z',
      )
      await wrapper.get('form.prop-editor').trigger('submit')
      expect(wrapper.emitted('update-property')).toEqual([
        [
          {
            kind: 'vertex',
            id: alice.id,
            key: 'when',
            cardinality: 'single',
            values: [{ kind: 'date', value: '2026-04-04T12:34:56Z' }],
          },
        ],
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('generates a UUID suggestion that can be saved', async () => {
    const uuidDetail: ElementDetailData = {
      kind: 'vertex',
      vertex: {
        vertex: { ...alice, props: { uid: [s('uuid', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')] } },
        outEdges: [],
        inEdges: [],
      },
    }
    const wrapper = mount(ElementDetail, { props: { detail: uuidDetail, loading: false } })
    await wrapper.get('button[aria-label="Edit uid"]').trigger('click')
    await wrapper.get('.suggestion-chip').trigger('click')
    const value = (wrapper.get('input[aria-label="uid value"]').element as HTMLInputElement).value
    expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    await wrapper.get('form.prop-editor').trigger('submit')
    expect(wrapper.emitted('update-property')).toEqual([
      [
        {
          kind: 'vertex',
          id: alice.id,
          key: 'uid',
          cardinality: 'single',
          values: [{ kind: 'uuid', value }],
        },
      ],
    ])
  })

  it('keeps an int kind when editing an int property', async () => {
    const ageDetail: ElementDetailData = {
      kind: 'vertex',
      vertex: {
        vertex: {
          ...alice,
          props: { age: [s('int', '31')] },
        },
        outEdges: [],
        inEdges: [],
      },
    }
    const wrapper = mount(ElementDetail, { props: { detail: ageDetail, loading: false } })
    await wrapper.get('button[aria-label="Edit age"]').trigger('click')
    await wrapper.get('input[aria-label="age value"]').setValue('32')
    await wrapper.get('form.prop-editor').trigger('submit')
    expect(wrapper.emitted('update-property')).toEqual([
      [
        {
          kind: 'vertex',
          id: alice.id,
          key: 'age',
          cardinality: 'single',
          values: [{ kind: 'int', value: '32' }],
        },
      ],
    ])
  })

  it('uses long when changing a string property to Integer', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    await wrapper.get('select[aria-label="name type"]').setValue('integer')
    await wrapper.get('input[aria-label="name value"]').setValue('32')
    await wrapper.get('form.prop-editor').trigger('submit')
    expect(wrapper.emitted('update-property')).toEqual([
      [
        {
          kind: 'vertex',
          id: alice.id,
          key: 'name',
          cardinality: 'single',
          values: [{ kind: 'long', value: '32' }],
        },
      ],
    ])
  })

  it('edits all values of a multi-valued property with Set/List cardinality', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    await wrapper.get('button[aria-label="Edit tags"]').trigger('click')
    expect(wrapper.findAll('.editor-value')).toHaveLength(2)
    expect((wrapper.get('input[type="radio"][value="set"]').element as HTMLInputElement).checked).toBe(true)
    await wrapper.get('input[type="radio"][value="list"]').setValue(true)
    await wrapper.get('textarea[aria-label="tags value 2"]').setValue('gamma')
    await wrapper.get('form.prop-editor').trigger('submit')
    expect(wrapper.emitted('update-property')).toEqual([
      [
        {
          kind: 'vertex',
          id: alice.id,
          key: 'tags',
          cardinality: 'list',
          values: [
            { kind: 'string', value: 'alpha' },
            { kind: 'string', value: 'gamma' },
          ],
        },
      ],
    ])
  })

  it('shows a validation error for an invalid integer and emits nothing', async () => {
    const ageDetail: ElementDetailData = {
      kind: 'vertex',
      vertex: {
        vertex: { ...alice, props: { age: [s('int', '31')] } },
        outEdges: [],
        inEdges: [],
      },
    }
    const wrapper = mount(ElementDetail, { props: { detail: ageDetail, loading: false } })
    await wrapper.get('button[aria-label="Edit age"]').trigger('click')
    await wrapper.get('input[aria-label="age value"]').setValue('abc')
    await wrapper.get('form.prop-editor').trigger('submit')
    expect(wrapper.emitted('update-property')).toBeUndefined()
    expect(wrapper.get('[role="alert"]').text()).toBe('Enter a whole number.')
    expect(wrapper.find('form.prop-editor').exists()).toBe(true)
  })

  it('renders a server error and disables controls while saving', async () => {
    const wrapper = mount(ElementDetail, {
      props: { detail, loading: false, error: 'server rejected this value' },
    })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    expect(wrapper.get('[role="alert"]').text()).toBe('server rejected this value')
    expect(wrapper.find('form.prop-editor').exists()).toBe(true)
    await wrapper.setProps({ saving: true })
    const save = wrapper.findAll('form.prop-editor button').find((b) => b.text().includes('Saving'))
    expect(save?.text()).toBe('Saving…')
    expect(save?.attributes('disabled')).toBeDefined()
    const cancel = wrapper.findAll('form.prop-editor button').find((b) => b.text() === 'Cancel')
    expect(cancel?.attributes('disabled')).toBeDefined()
  })

  it('blocks switching properties and submitting while a save is in flight', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    await wrapper.get('textarea[aria-label="name value"]').setValue('Alicia')
    await wrapper.setProps({ saving: true })

    expect(wrapper.get('button[aria-label="Edit tags"]').attributes('disabled')).toBeDefined()
    await wrapper.get('button[aria-label="Edit tags"]').trigger('click')
    await wrapper.get('form.prop-editor').trigger('submit')

    expect(wrapper.find('select[aria-label="name type"]').exists()).toBe(true)
    expect(wrapper.find('textarea[aria-label="tags value 2"]').exists()).toBe(false)
    expect(wrapper.emitted('update-property')).toBeUndefined()
  })

  it('normalizes the value when changing a non-boolean property to Boolean', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    await wrapper.get('select[aria-label="name type"]').setValue('boolean')
    const value = wrapper.get('select[aria-label="name value"]')
    expect((value.element as HTMLSelectElement).value).toBe('true')
    await wrapper.get('form.prop-editor').trigger('submit')
    expect(wrapper.emitted('update-property')).toEqual([
      [
        {
          kind: 'vertex',
          id: alice.id,
          key: 'name',
          cardinality: 'single',
          values: [{ kind: 'bool', value: true }],
        },
      ],
    ])
  })

  it('closes the editor when a new detail arrives', async () => {
    const wrapper = mount(ElementDetail, { props: { detail, loading: false } })
    await wrapper.get('button[aria-label="Edit name"]').trigger('click')
    expect(wrapper.find('form.prop-editor').exists()).toBe(true)
    const bobDetail: ElementDetailData = {
      kind: 'vertex',
      vertex: { vertex: bob, outEdges: [], inEdges: [] },
    }
    await wrapper.setProps({ detail: bobDetail })
    expect(wrapper.find('form.prop-editor').exists()).toBe(false)
  })

  it('hides Edit for unsupported scalar kinds', () => {
    const bigDetail: ElementDetailData = {
      kind: 'vertex',
      vertex: {
        vertex: { ...alice, props: { big: [s('bigint', '12345678901234567890')] } },
        outEdges: [],
        inEdges: [],
      },
    }
    const wrapper = mount(ElementDetail, { props: { detail: bigDetail, loading: false } })
    expect(wrapper.find('button[aria-label="Edit big"]').exists()).toBe(false)
    expect(wrapper.find('.prop-edit').exists()).toBe(false)
  })

  it('edits edge properties with single cardinality', async () => {
    const edgeDetail: ElementDetailData = {
      kind: 'edge',
      edge: {
        edge: {
          id: { type: 'string', value: 'k1' },
          label: 'gvknows',
          outV: alice.id,
          inV: bob.id,
          props: { weight: [s('double', 0.5)] },
        },
        outV: alice,
        inV: bob,
      },
    }
    const wrapper = mount(ElementDetail, { props: { detail: edgeDetail, loading: false } })
    await wrapper.get('button[aria-label="Edit weight"]').trigger('click')
    await wrapper.get('input[aria-label="weight value"]').setValue('2.5')
    await wrapper.get('form.prop-editor').trigger('submit')
    expect(wrapper.emitted('update-property')).toEqual([
      [
        {
          kind: 'edge',
          id: { type: 'string', value: 'k1' },
          key: 'weight',
          cardinality: 'single',
          values: [{ kind: 'double', value: '2.5' }],
        },
      ],
    ])
  })
})
