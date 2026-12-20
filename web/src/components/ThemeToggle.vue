<script setup lang="ts">
import { computed } from 'vue'
import { resolvedTheme, setThemePreference } from '../theme'

const isDark = computed(() => resolvedTheme.value === 'dark')
const accessibleLabel = computed(
  () => `Theme: ${resolvedTheme.value}; switch to ${isDark.value ? 'light' : 'dark'}`,
)
const displayLabel = computed(() => (isDark.value ? 'Dark' : 'Light'))

function toggleTheme() {
  setThemePreference(isDark.value ? 'light' : 'dark')
}
</script>

<template>
  <button
    type="button"
    class="theme-toggle"
    role="switch"
    :aria-checked="isDark"
    :aria-label="accessibleLabel"
    :title="accessibleLabel"
    @click="toggleTheme"
  >
    <span class="theme-track" aria-hidden="true">
      <svg
        class="theme-icon theme-sun"
        viewBox="0 0 24 24"
        width="10"
        height="10"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        focusable="false"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.42-1.42" />
      </svg>
      <svg
        class="theme-icon theme-moon"
        viewBox="0 0 24 24"
        width="10"
        height="10"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        focusable="false"
      >
        <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
      </svg>
      <span class="theme-thumb"></span>
    </span>
    <span class="theme-label" aria-hidden="true">{{ displayLabel }}</span>
  </button>
</template>

<style scoped>
.theme-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 3px 9px 3px 6px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-panel);
  color: var(--fg-muted);
  font: 600 10px/1 var(--font-sans);
  letter-spacing: 0.02em;
  transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease;
}

.theme-toggle:hover {
  border-color: var(--fg-muted);
  background: var(--bg-panel);
  color: var(--fg);
}

.theme-track {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 40px;
  height: 20px;
  padding: 0 5px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-subtle);
  flex: none;
}

.theme-icon {
  position: relative;
  z-index: 1;
  width: 10px;
  height: 10px;
  flex: none;
}

.theme-sun {
  color: var(--rust);
}

.theme-moon {
  color: var(--fg-muted);
}

.theme-toggle[aria-checked='true'] .theme-sun {
  color: var(--fg-muted);
}

.theme-toggle[aria-checked='true'] .theme-moon {
  color: var(--rust);
}

.theme-thumb {
  position: absolute;
  z-index: 0;
  top: 1px;
  left: 1px;
  width: 16px;
  height: 16px;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  background: var(--bg-panel);
  box-shadow: var(--shadow-sm);
  transition: transform 160ms ease;
}

.theme-toggle[aria-checked='true'] .theme-thumb {
  transform: translateX(18px);
}

.theme-label {
  min-width: 25px;
  text-align: left;
}
</style>
