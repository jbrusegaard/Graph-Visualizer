import { writeFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// Vite empties outDir on build; keep the placeholder that lets `go build`
// compile with the embed directive before the UI is built.
function keepDistPlaceholder() {
  return {
    name: 'keep-dist-placeholder',
    closeBundle() {
      writeFileSync('dist/.keep', '')
    },
  }
}

export default defineConfig({
  plugins: [vue(), keepDistPlaceholder()],
  build: { outDir: 'dist' },
  server: { proxy: { '/api': 'http://127.0.0.1:8765' } },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
})
