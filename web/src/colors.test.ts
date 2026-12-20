import { describe, expect, it } from 'vitest'
import { labelColor } from './colors'

describe('labelColor', () => {
  it('uses the validated light and dark categorical slots', () => {
    expect(labelColor('person', 'light')).toBe('#f2a600')
    expect(labelColor('person', 'dark')).toBe('#d28e05')
    expect(labelColor('project', 'light')).toBe('#ec4647')
    expect(labelColor('project', 'dark')).toBe('#eb6263')
  })

  it('keeps light as the default for existing callers', () => {
    expect(labelColor('person')).toBe('#f2a600')
  })
})
