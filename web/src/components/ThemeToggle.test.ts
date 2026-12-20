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
  it('is a dark/light switch that reflects and flips the resolved theme', async () => {
    const wrapper = mount(ThemeToggle)
    const button = wrapper.get('button')

    expect(button.attributes('role')).toBe('switch')
    expect(button.attributes('aria-checked')).toBe('false')
    expect(button.attributes('aria-label')).toBe('Theme: light; switch to dark')
    expect(button.text()).toContain('Light')
    expect(wrapper.findAll('.theme-icon')).toHaveLength(2)

    await button.trigger('click')
    expect(themePreference.value).toBe('dark')
    expect(resolvedTheme.value).toBe('dark')
    expect(button.attributes('aria-checked')).toBe('true')
    expect(button.attributes('aria-label')).toBe('Theme: dark; switch to light')
    expect(button.text()).toContain('Dark')

    await button.trigger('click')
    expect(themePreference.value).toBe('light')
    expect(resolvedTheme.value).toBe('light')
    expect(button.attributes('aria-checked')).toBe('false')
    expect(button.attributes('aria-label')).toBe('Theme: light; switch to dark')
    expect(button.text()).toContain('Light')
  })

  it('switches away from a system preference to the opposite explicit mode', async () => {
    themePreference.value = 'system'
    resolvedTheme.value = 'dark'
    const wrapper = mount(ThemeToggle)
    const button = wrapper.get('button')

    expect(button.attributes('aria-checked')).toBe('true')
    expect(button.attributes('aria-label')).toBe('Theme: dark; switch to light')

    await button.trigger('click')
    expect(themePreference.value).toBe('light')
    expect(resolvedTheme.value).toBe('light')
  })
})
