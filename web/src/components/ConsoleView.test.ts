import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ConsoleView from './ConsoleView.vue'
import { useConsoleStore } from '../stores/console'

vi.mock('@codemirror/view', () => ({
  EditorView: class {
    static updateListener = { of: () => ({}) }
    static theme = () => ({})
    destroy() {}
    dispatch() {}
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
vi.mock('cytoscape', () => {
  const fn: any = vi.fn(() => ({
    on: vi.fn(),
    destroy: vi.fn(),
    elements: vi.fn(() => ({ unselect: vi.fn() })),
    getElementById: vi.fn(() => ({ select: vi.fn() })),
    fit: vi.fn(),
    layout: vi.fn(() => ({ run: vi.fn() })),
  }))
  fn.use = vi.fn()
  return { default: fn }
})
vi.mock('cytoscape-fcose', () => ({ default: {} }))

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

describe('ConsoleView', () => {
  it('renders the persistent mutation notice', () => {
    const wrapper = mount(ConsoleView)
    expect(wrapper.find('.notice').text()).toContain('mutations apply immediately')
    expect(wrapper.find('.notice').text()).toContain('maxResults only limits what is shown')
  })

  it('renders the error pane when the store has an error', () => {
    const store = useConsoleStore()
    store.error = 'syntax error near nope'
    const wrapper = mount(ConsoleView)
    expect(wrapper.find('.console-error').text()).toContain('syntax error near nope')
  })

  it('renders the truncated banner when the result is truncated', () => {
    const store = useConsoleStore()
    store.result = { results: [{ type: 'scalar', scalar: { kind: 'long', value: '1' } }], truncated: true }
    const wrapper = mount(ConsoleView)
    expect(wrapper.find('.truncated').text()).toContain('maxResults')
  })
})
