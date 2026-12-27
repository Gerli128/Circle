import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/browser',
  workers: 1,
  use: {
    baseURL: process.env.CIRCLE_ORIGIN ?? 'http://127.0.0.1:3000',
    launchOptions: { executablePath: process.env.CIRCLE_TEST_CHROMIUM },
  },
})
