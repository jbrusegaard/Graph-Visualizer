import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:8765',
  },
  webServer: {
    command: '../bin/gremlin-viewer --no-open --addr 127.0.0.1:8765',
    url: 'http://127.0.0.1:8765/api/health',
    reuseExistingServer: true,
    timeout: 30_000,
  },
})
