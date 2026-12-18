import { ref, type Ref } from 'vue'

export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'gremlin-viewer.theme'

export const themePreference: Ref<ThemePreference> = ref('system')
export const resolvedTheme: Ref<ResolvedTheme> = ref('light')

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)'
let initialized = false

function readStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system'

  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'system' || stored === 'light' || stored === 'dark') return stored
  } catch {
    // Storage can be unavailable in privacy-restricted browser contexts.
  }

  return 'system'
}

function getMediaQuery(): MediaQueryList | undefined {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined

  try {
    return window.matchMedia(DARK_MEDIA_QUERY)
  } catch {
    return undefined
  }
}

function resolveTheme(preference: ThemePreference, mediaQuery?: MediaQueryList): ResolvedTheme {
  if (preference !== 'system') return preference
  const query = mediaQuery ?? getMediaQuery()
  return query?.matches ? 'dark' : 'light'
}

function applyTheme(): void {
  if (typeof document === 'undefined' || !document.documentElement) return

  document.documentElement.dataset.theme = themePreference.value
  document.documentElement.style.colorScheme = resolvedTheme.value
}

function handleMediaChange(event: MediaQueryListEvent): void {
  if (themePreference.value !== 'system') return

  resolvedTheme.value = event.matches ? 'dark' : 'light'
  applyTheme()
}

function persistPreference(preference: ThemePreference): void {
  if (typeof window === 'undefined') return

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference)
  } catch {
    // A failed persistence write must not prevent the in-memory theme change.
  }
}

export function initTheme(): void {
  if (initialized) return
  initialized = true

  const mediaQuery = getMediaQuery()
  themePreference.value = readStoredPreference()
  resolvedTheme.value = resolveTheme(themePreference.value, mediaQuery)
  applyTheme()

  if (!mediaQuery) return

  try {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange)
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleMediaChange)
    }
  } catch {
    // A missing or restricted media-query API must not block startup.
  }
}

export function setThemePreference(preference: ThemePreference): void {
  themePreference.value = preference
  resolvedTheme.value = resolveTheme(preference)
  persistPreference(preference)
  applyTheme()
}

export function cycleThemePreference(): ThemePreference {
  const next: ThemePreference = themePreference.value === 'system'
    ? 'light'
    : themePreference.value === 'light'
      ? 'dark'
      : 'system'

  setThemePreference(next)
  return next
}
