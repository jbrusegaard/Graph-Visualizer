import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'gremlin-viewer.theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'
type ChangeListener = (event: MediaQueryListEvent) => void

function stubMatchMedia(initialDark: boolean) {
  const listeners = new Set<ChangeListener>()
  const mediaQueryList = {
    matches: initialDark,
    media: DARK_QUERY,
    onchange: null,
    addEventListener: vi.fn((type: string, listener: ChangeListener) => {
      if (type === 'change') listeners.add(listener)
    }),
    removeEventListener: vi.fn(),
    addListener: vi.fn((listener: ChangeListener) => {
      listeners.add(listener)
    }),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }
  const matchMedia = vi.fn(() => mediaQueryList)
  vi.stubGlobal('matchMedia', matchMedia)

  return {
    matchMedia,
    listeners,
    change(matches: boolean) {
      mediaQueryList.matches = matches
      const event = { matches, media: DARK_QUERY } as MediaQueryListEvent
      for (const listener of listeners) listener(event)
    },
  }
}

async function loadTheme() {
  const theme = await import('./theme')
  theme.initTheme()
  return theme
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.style.colorScheme = ''
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.style.colorScheme = ''
})

describe('theme preference module', () => {
  it('defaults to system and resolves the mocked OS dark theme', async () => {
    stubMatchMedia(true)
    const { themePreference, resolvedTheme } = await loadTheme()

    expect(themePreference.value).toBe('system')
    expect(resolvedTheme.value).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('system')
    expect(document.documentElement.style.colorScheme).toBe('dark')
  })

  it('honors stored light over a mocked OS dark theme', async () => {
    localStorage.setItem(STORAGE_KEY, 'light')
    stubMatchMedia(true)
    const { themePreference, resolvedTheme } = await loadTheme()

    expect(themePreference.value).toBe('light')
    expect(resolvedTheme.value).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')
  })

  it('honors stored dark over a mocked OS light theme', async () => {
    localStorage.setItem(STORAGE_KEY, 'dark')
    stubMatchMedia(false)
    const { themePreference, resolvedTheme } = await loadTheme()

    expect(themePreference.value).toBe('dark')
    expect(resolvedTheme.value).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')
  })

  it('persists an explicit choice and updates the root element', async () => {
    stubMatchMedia(false)
    const theme = await loadTheme()

    theme.setThemePreference('dark')

    expect(theme.themePreference.value).toBe('dark')
    expect(theme.resolvedTheme.value).toBe('dark')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')
  })

  it('follows OS changes only while system preference is active', async () => {
    const media = stubMatchMedia(true)
    const theme = await loadTheme()

    media.change(false)
    expect(theme.resolvedTheme.value).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('system')
    expect(document.documentElement.style.colorScheme).toBe('light')

    theme.setThemePreference('light')
    media.change(true)
    expect(theme.resolvedTheme.value).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')

    theme.setThemePreference('system')
    expect(theme.resolvedTheme.value).toBe('dark')
    media.change(false)
    expect(theme.resolvedTheme.value).toBe('light')
  })

  it('falls back to system for invalid stored values', async () => {
    localStorage.setItem(STORAGE_KEY, 'invalid')
    stubMatchMedia(true)
    const { themePreference, resolvedTheme } = await loadTheme()

    expect(themePreference.value).toBe('system')
    expect(resolvedTheme.value).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('system')
  })

  it('falls back safely when storage is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage denied')
    })
    stubMatchMedia(true)
    const theme = await loadTheme()

    expect(theme.themePreference.value).toBe('system')
    expect(theme.resolvedTheme.value).toBe('dark')
    expect(() => theme.setThemePreference('dark')).not.toThrow()
    expect(theme.themePreference.value).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('falls back safely when matchMedia is unavailable', async () => {
    vi.stubGlobal('matchMedia', undefined)
    const { themePreference, resolvedTheme } = await loadTheme()

    expect(themePreference.value).toBe('system')
    expect(resolvedTheme.value).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('system')
    expect(document.documentElement.style.colorScheme).toBe('light')
  })

  it('initializes idempotently with one media-query listener', async () => {
    const media = stubMatchMedia(false)
    const theme = await loadTheme()

    theme.initTheme()

    expect(media.matchMedia).toHaveBeenCalledTimes(1)
    expect(media.listeners.size).toBe(1)
  })

  it('cycles system to light to dark to system', async () => {
    stubMatchMedia(false)
    const theme = await loadTheme()

    expect(theme.cycleThemePreference()).toBe('light')
    expect(theme.cycleThemePreference()).toBe('dark')
    expect(theme.cycleThemePreference()).toBe('system')
    expect(theme.themePreference.value).toBe('system')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('system')
  })
})
