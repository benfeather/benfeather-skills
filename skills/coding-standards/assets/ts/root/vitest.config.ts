import { defineConfig } from 'vitest/config'

/** The Vitest config every package's `vitest.config.ts` re-exports. */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    slowTestThreshold: 100,
    testTimeout: 2000,
    hookTimeout: 2000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/cli.ts'],
      reporter: ['text-summary', ['text', { skipFull: true }], 'json'],
      reportOnFailure: true,
      reportsDirectory: './.tmp/coverage',
      thresholds: { 100: true },
    },
  },
})
