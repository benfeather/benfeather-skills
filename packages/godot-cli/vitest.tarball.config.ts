import { testLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { defineConfig } from 'vitest/config'

// Run through Bun (`bun --bun vitest`): the test spawns the installed command with Bun's APIs.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/tarball.test.ts'],
    slowTestThreshold: 5000,
    testTimeout: testLimitMs,
    hookTimeout: testLimitMs,
  },
})
