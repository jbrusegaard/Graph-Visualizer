import { describe, expect, it } from 'vitest'
import { graphThemeColors } from './graphTheme'

describe('graphThemeColors', () => {
  it('returns the exact light graph palette', () => {
    expect(graphThemeColors('light')).toEqual({
      foreground: '#202a24',
      outline: '#fbf8f1',
      selected: '#b34824',
      edge: '#b8ae9c',
      edgeHover: '#5f6a62',
      labelBackground: '#fbf8f1',
      labelBorder: '#d7cebd',
    })
  })

  it('returns the exact dark graph palette', () => {
    expect(graphThemeColors('dark')).toEqual({
      foreground: '#e9e3d4',
      outline: '#161e19',
      selected: '#e08a5e',
      edge: '#5d7065',
      edgeHover: '#a8a797',
      labelBackground: '#161e19',
      labelBorder: '#34463a',
    })
  })
})
