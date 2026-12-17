import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globalSetup: [
      'test/sweep-temp.ts',
      'test/whole-suite-lock.ts',
      'test/e2e/prebuilt-web.ts',
      'test/e2e/shared-browser.ts',
    ],
    setupFiles: ['test/setup.ts'],
    include: ['test/e2e/**/*.test.ts', 'extensions/*/test/e2e/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    maxWorkers: 8,
    // Under an agent Vitest's minimal reporter is silent for passing files, and off a TTY the default one prints a file
    // only when it ends: disable-each.test.ts then stays silent for minutes and trips the lander's stall limit.
    // Verbose prints each test as it finishes.
    reporters: ['verbose'],
  },
})
