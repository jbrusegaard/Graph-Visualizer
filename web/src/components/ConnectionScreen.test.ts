import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ConnectionScreen from './ConnectionScreen.vue'
import ThemeToggle from './ThemeToggle.vue'
import * as client from '../api/client'

vi.mock('../api/client', () => ({
  createConnection: vi.fn(),
  closeConnection: vi.fn(),
}))

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

describe('ConnectionScreen', () => {
  it('includes the shared theme toggle in the connection header', () => {
    const wrapper = mount(ConnectionScreen)

    expect(wrapper.get('.connect-head').findComponent(ThemeToggle).exists()).toBe(true)
  })

  it('rejects credentials embedded in the server URL', async () => {
    const wrapper = mount(ConnectionScreen)
    await wrapper
      .get('input[placeholder="ws://localhost:8182/gremlin"]')
      .setValue('wss://alice:secret@example.com/gremlin')
    await wrapper.get('form.connect-form').trigger('submit')

    expect(client.createConnection).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('Remove credentials')
    expect(localStorage.getItem('gremlin-viewer.profiles')).toBeNull()
  })
})
