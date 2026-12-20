import type { ResolvedTheme } from './theme'

// Stable label → color mapping shared by graph nodes, the legend and chips.
// These slots are validated for categorical use on their respective surfaces.
const LIGHT_PALETTE = [
  '#257de0',
  '#f47230',
  '#00b894',
  '#f2a600',
  '#ee7fac',
  '#008a17',
  '#6a4ce2',
  '#ec4647',
]
const DARK_PALETTE = [
  '#338ced',
  '#e76624',
  '#00a888',
  '#d28e05',
  '#e24d8b',
  '#0aac23',
  '#9887ef',
  '#eb6263',
]

export function labelColor(label: string, theme: ResolvedTheme = 'light'): string {
  let hash = 0
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) | 0
  }
  const palette = theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE
  return palette[Math.abs(hash) % palette.length]
}
