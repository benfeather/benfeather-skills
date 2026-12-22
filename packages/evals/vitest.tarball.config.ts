import { testLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/tarball.test.ts'],
    slowTestThreshold: 1000,
    testTimeout: testLimitMs,
    hookTimeout: testLimitMs,
  },
})
