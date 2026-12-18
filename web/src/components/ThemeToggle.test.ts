import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ThemeToggle from './ThemeToggle.vue'
import { resolvedTheme, themePreference } from '../theme'

beforeEach(() => {
  themePreference.value = 'system'
  resolvedTheme.value = 'light'
  localStorage.clear()
})

describe('ThemeToggle', () => {
  it('exposes the current preference and cycles system, light, and dark', async () => {
    const wrapper = mount(ThemeToggle)
    const button = wrapper.get('button')

    expect(button.attributes('aria-label')).toBe('Theme: system; change theme')
    expect(button.attributes('title')).toBe('Theme: system; change theme')
    expect(button.text()).toContain('system')
    expect(wrapper.find('svg').exists()).toBe(true)

    await button.trigger('click')
    expect(themePreference.value).toBe('light')
    expect(button.attributes('aria-label')).toBe('Theme: light; change theme')
    expect(button.text()).toContain('light')

    await button.trigger('click')
    expect(themePreference.value).toBe('dark')
    expect(button.attributes('aria-label')).toBe('Theme: dark; change theme')
    expect(button.text()).toContain('dark')

    await button.trigger('click')
    expect(themePreference.value).toBe('system')
    expect(button.attributes('aria-label')).toBe('Theme: system; change theme')
    expect(button.text()).toContain('system')
  })
})
