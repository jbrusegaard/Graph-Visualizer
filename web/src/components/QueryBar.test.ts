import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import QueryBar from './QueryBar.vue'
import { useQueryStore } from '../stores/query'
import { useWorkspaceStore } from '../stores/workspace'
import { useConnectionsStore } from '../stores/connections'
import { useBrowseStore } from '../stores/browse'
import * as client from '../api/client'

vi.mock('@codemirror/view', () => ({
  EditorView: class {
    static updateListener = { of: () => ({}) }
    static theme = () => ({})
    destroy() {}
    dispatch() {}
    focus() {}
    state = { doc: { toString: () => '' } }
  },
  keymap: { of: () => ({}) },
}))
vi.mock('@codemirror/state', () => ({ EditorState: { create: () => ({}) } }))
vi.mock('@codemirror/commands', () => ({ defaultKeymap: [] }))
vi.mock('@codemirror/language', () => ({ StreamLanguage: { define: () => ({}) } }))
vi.mock('@codemirror/legacy-modes/mode/groovy', () => ({ groovy: {} }))
vi.mock('../gremlin/completion', () => ({ gremlinAutocompletion: () => ({}) }))
vi.mock('../gremlin/hint', () => ({ gremlinHint: () => ({}) }))
vi.mock('../api/client', () => ({
  runQuery: vi.fn(), fetchElements: vi.fn(), fetchSubgraph: vi.fn(), fetchElement: vi.fn(),
}))

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  vi.clearAllMocks()
  const connections = useConnectionsStore()
  connections.activeId = 'c1'
  connections.activeProfile = { id: 'p1', name: 'Local', url: 'ws://localhost:8182/gremlin', traversalSource: 'g' }
  connections.status = 'connected'
})

const button = (wrapper: ReturnType<typeof mount>, text: string) =>
  wrapper.findAll('button').find((b) => b.text().includes(text))!

describe('QueryBar', () => {
  it('renders the persistent mutation notice', () => {
    const wrapper = mount(QueryBar)
    expect(wrapper.find('.notice').text()).toContain('mutations apply immediately')
    expect(wrapper.find('.notice').text()).toContain('maxResults only limits what is shown')
  })

  it('shows query and browse errors in the shared error pane', () => {
    const query = useQueryStore()
    query.error = 'syntax error near nope'
    expect(mount(QueryBar).find('.console-error').text()).toContain('syntax error near nope')
    query.error = null
    useBrowseStore().error = 'elements boom'
    expect(mount(QueryBar).find('.console-error').text()).toContain('elements boom')
  })

  it('Run submits the script with timeout and maxResults', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [], truncated: false })
    const query = useQueryStore()
    query.script = "g.V().hasLabel('gvperson').count()"
    const wrapper = mount(QueryBar)
    await button(wrapper, 'Run').trigger('click')
    await flushPromises()
    expect(client.runQuery).toHaveBeenCalledWith('c1', {
      script: "g.V().hasLabel('gvperson').count()",
      timeoutMs: 30000,
      maxResults: 1000,
    })
    expect(useWorkspaceStore().source).toBe('query')
  })

  it('History popover loads a stored script without running it and clears history', async () => {
    const query = useQueryStore()
    query.history = ['g.V()', 'g.E()']
    const wrapper = mount(QueryBar)
    await button(wrapper, 'History').trigger('click')
    await wrapper.findAll('.history-item').find((b) => b.text() === 'g.E()')!.trigger('click')
    expect(query.script).toBe('g.E()')
    expect(client.runQuery).not.toHaveBeenCalled()
    expect(wrapper.find('.history-popover').exists()).toBe(false)
    await button(wrapper, 'History').trigger('click')
    await button(wrapper, 'Clear history').trigger('click')
    expect(query.history).toEqual([])
  })

  it('History popover hides Clear history when empty and titles stored scripts', async () => {
    const query = useQueryStore()
    query.history = []
    const wrapper = mount(QueryBar)
    await button(wrapper, 'History').trigger('click')
    expect(wrapper.find('.history-popover').text()).toContain('No history yet.')
    expect(wrapper.findAll('button').some((b) => b.text().includes('Clear history'))).toBe(false)
    query.history = ['g.V().hasLabel("gvperson")']
    await nextTick()
    expect(wrapper.find('.history-item').attributes('title')).toBe('g.V().hasLabel("gvperson")')
  })

  it('Options popover edits timeout and max results', async () => {
    const query = useQueryStore()
    const wrapper = mount(QueryBar)
    await button(wrapper, 'Options').trigger('click')
    await wrapper.get('input[aria-label="Timeout ms"]').setValue('5000')
    await wrapper.get('input[aria-label="Max results"]').setValue('25')
    expect(query.timeoutMs).toBe(5000)
    expect(query.maxResults).toBe(25)
  })

  it('switching between History and Options keeps them mutually exclusive', async () => {
    const wrapper = mount(QueryBar)
    await button(wrapper, 'History').trigger('click')
    expect(wrapper.find('.history-popover').exists()).toBe(true)
    await button(wrapper, 'Options').trigger('click')
    expect(wrapper.find('.history-popover').exists()).toBe(false)
    expect(wrapper.find('.options-popover').exists()).toBe(true)
    await button(wrapper, 'History').trigger('click')
    expect(wrapper.find('.options-popover').exists()).toBe(false)
    expect(wrapper.find('.history-popover').exists()).toBe(true)
  })

  it('Run closes an open popover', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [], truncated: false })
    const wrapper = mount(QueryBar)
    await button(wrapper, 'Options').trigger('click')
    expect(wrapper.find('.options-popover').exists()).toBe(true)
    await button(wrapper, 'Run').trigger('click')
    await flushPromises()
    expect(wrapper.find('.options-popover').exists()).toBe(false)
  })

  it('outside click closes an open popover while clicks inside it keep it open', async () => {
    const wrapper = mount(QueryBar, { attachTo: document.body })
    try {
      await button(wrapper, 'Options').trigger('click')
      expect(wrapper.find('.options-popover').exists()).toBe(true)
      wrapper.get('input[aria-label="Max results"]').element.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      )
      await nextTick()
      expect(wrapper.find('.options-popover').exists()).toBe(true)

      wrapper.get('.editor-host').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await nextTick()
      expect(wrapper.find('.options-popover').exists()).toBe(false)

      await button(wrapper, 'History').trigger('click')
      expect(wrapper.find('.history-popover').exists()).toBe(true)
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await nextTick()
      expect(wrapper.find('.history-popover').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('Escape closes an open popover', async () => {
    const wrapper = mount(QueryBar, { attachTo: document.body })
    try {
      await button(wrapper, 'History').trigger('click')
      expect(wrapper.find('.history-popover').exists()).toBe(true)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await nextTick()
      expect(wrapper.find('.history-popover').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })
})
