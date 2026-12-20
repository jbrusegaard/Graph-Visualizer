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
    foreground: '#202a24',
    outline: '#fbf8f1',
    selected: '#b34824',
    edge: '#b8ae9c',
    edgeHover: '#5f6a62',
    labelBackground: '#fbf8f1',
    labelBorder: '#d7cebd',
  },
  dark: {
    foreground: '#e9e3d4',
    outline: '#161e19',
    selected: '#e08a5e',
    edge: '#5d7065',
    edgeHover: '#a8a797',
    labelBackground: '#161e19',
    labelBorder: '#34463a',
  },
}

export function graphThemeColors(theme: ResolvedTheme): GraphThemeColors {
  return { ...colors[theme] }
}
