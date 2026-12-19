import type { ResolvedTheme } from './theme'

export interface GraphThemeColors {
  foreground: string
  outline: string
  selected: string
  edge: string
  edgeHover: string
  labelBackground: string
  labelBorder: string
}

const colors: Record<ResolvedTheme, GraphThemeColors> = {
  light: {
    foreground: '#1f2933',
    outline: '#ffffff',
    selected: '#0f766e',
    edge: '#9aa5b1',
    edgeHover: '#5b6772',
    labelBackground: '#ffffff',
    labelBorder: '#cfd6dd',
  },
  dark: {
    foreground: '#e4e9ee',
    outline: '#101418',
    selected: '#2dd4bf',
    edge: '#6b7885',
    edgeHover: '#93a0ac',
    labelBackground: '#171c21',
    labelBorder: '#2a323b',
  },
}

export function graphThemeColors(theme: ResolvedTheme): GraphThemeColors {
  return { ...colors[theme] }
}
