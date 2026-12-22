import { testLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'tests/tarball.test.ts'],
    slowTestThreshold: 100,
    testTimeout: testLimitMs,
    hookTimeout: testLimitMs,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/cli.ts'],
      reporter: ['text-summary', 'json'],
      reportOnFailure: true,
      reportsDirectory: './.tmp/coverage',
      thresholds: { branches: 100, functions: 100, lines: 100, statements: 100 },
    },
  },
})
