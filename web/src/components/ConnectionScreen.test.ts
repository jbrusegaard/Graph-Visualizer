import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ConnectionScreen from './ConnectionScreen.vue'
import ThemeToggle from './ThemeToggle.vue'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('ConnectionScreen', () => {
  it('includes the shared theme toggle in the connection header', () => {
    const wrapper = mount(ConnectionScreen)

    expect(wrapper.get('.connect-head').findComponent(ThemeToggle).exists()).toBe(true)
  })
})
