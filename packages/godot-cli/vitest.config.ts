import { defineConfig } from 'vitest/config'

// Run through Bun (`bun --bun vitest`): the tool calls Bun's APIs.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // pools.ts gives each test pools of its own, away from the machine's.
    setupFiles: ['tests/matchers.ts', 'tests/pools.ts'],
    pool: 'forks',
    environment: 'node',
    slowTestThreshold: 100,
    testTimeout: 120_000,
  },
})
