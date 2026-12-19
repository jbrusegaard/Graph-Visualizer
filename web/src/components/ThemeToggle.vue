<script setup lang="ts">
import { computed } from 'vue'
import { cycleThemePreference, resolvedTheme, themePreference } from '../theme'

const accessibleLabel = computed(() => `Theme: ${themePreference.value}; change theme`)
const displayLabel = computed(() => {
  const preference = themePreference.value
  return preference.charAt(0).toUpperCase() + preference.slice(1)
})
</script>

<template>
  <button
    type="button"
    class="btn theme-toggle"
    :aria-label="accessibleLabel"
    :title="accessibleLabel"
    @click="cycleThemePreference"
  >
    <svg
      v-if="resolvedTheme === 'light'"
      class="theme-icon"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.42-1.42" />
    </svg>
    <svg
      v-else
      class="theme-icon"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
    </svg>
    <span>{{ displayLabel }}</span>
  </button>
</template>

<style scoped>
.theme-toggle {
  flex: none;
  gap: var(--space-1);
  padding: 5px 8px;
  font-size: var(--text-sm);
}

.theme-icon {
  flex: none;
}
</style>
