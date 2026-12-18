import type { ResolvedTheme } from './theme'

export interface GraphThemeColors {
  foreground: string
  outline: string
  selected: string
  edge: string
  labelBackground: string
}

const colors: Record<ResolvedTheme, GraphThemeColors> = {
  light: {
    foreground: '#1f2933',
    outline: '#ffffff',
    selected: '#0f766e',
    edge: '#9aa5b1',
    labelBackground: '#ffffff',
  },
  dark: {
    foreground: '#e4e9ee',
    outline: '#101418',
    selected: '#2dd4bf',
    edge: '#6b7885',
    labelBackground: '#171c21',
  },
}

export function graphThemeColors(theme: ResolvedTheme): GraphThemeColors {
  return { ...colors[theme] }
}
