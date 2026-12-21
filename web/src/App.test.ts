import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import App from './App.vue'
import { useConnectionsStore } from './stores/connections'
import * as client from './api/client'

vi.mock('./api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api/client')>()
  return {
    ...actual,
    closeConnectionOnUnload: vi.fn(),
  }
})

vi.mock('./components/ConnectionScreen.vue', () => ({
  default: { name: 'ConnectionScreen', template: '<div class="connection-screen-stub" />' },
}))

vi.mock('./components/Workspace.vue', () => ({
  default: { name: 'Workspace', template: '<div class="workspace-stub" />' },
}))

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  vi.clearAllMocks()
})

describe('App', () => {
  it('closes the active connection when the page is hidden', () => {
    const connections = useConnectionsStore()
    connections.activeId = 'c1'
    const wrapper = mount(App)

    window.dispatchEvent(new Event('pagehide'))

    expect(client.closeConnectionOnUnload).toHaveBeenCalledWith('c1')
    wrapper.unmount()
  })

  it('does not close a connection when there is no active connection', () => {
    const wrapper = mount(App)

    window.dispatchEvent(new Event('pagehide'))

    expect(client.closeConnectionOnUnload).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('removes the pagehide listener on unmount', () => {
    const connections = useConnectionsStore()
    connections.activeId = 'c1'
    const wrapper = mount(App)

    wrapper.unmount()
    window.dispatchEvent(new Event('pagehide'))

    expect(client.closeConnectionOnUnload).not.toHaveBeenCalled()
  })
})
