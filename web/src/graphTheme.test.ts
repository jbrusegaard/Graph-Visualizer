import { describe, expect, it } from 'vitest'
import { graphThemeColors } from './graphTheme'

describe('graphThemeColors', () => {
  it('returns the exact light graph palette', () => {
    expect(graphThemeColors('light')).toEqual({
      foreground: '#1f2933',
      outline: '#ffffff',
      selected: '#0f766e',
      edge: '#9aa5b1',
      labelBackground: '#ffffff',
    })
  })

  it('returns the exact dark graph palette', () => {
    expect(graphThemeColors('dark')).toEqual({
      foreground: '#e4e9ee',
      outline: '#101418',
      selected: '#2dd4bf',
      edge: '#6b7885',
      labelBackground: '#171c21',
    })
  })
})
