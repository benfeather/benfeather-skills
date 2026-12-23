import { defineConfig } from 'vitest/config'

/** The Vitest config every package's `vitest.config.ts` re-exports. */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    slowTestThreshold: 100,
    testTimeout: 1000,
    hookTimeout: 1000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', ['text', { skipFull: true }], 'json'],
      reportOnFailure: true,
      reportsDirectory: './.tmp/coverage',
      thresholds: { 100: true },
    },
  },
})
