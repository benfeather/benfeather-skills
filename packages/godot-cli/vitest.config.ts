import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { defineConfig } from 'vitest/config'

// Run through Bun (`bun --bun vitest`): the tool calls Bun's APIs.
export default defineConfig({
  // node_modules is read-only where Nix builds the check
  cacheDir: join(tmpdir(), 'godot-dev-vitest-cache'),
  test: {
    fsModuleCachePath: join(tmpdir(), 'godot-dev-vitest-cache', 'modules'),
    include: ['tests/**/*.test.ts'],
    // support/pools.ts gives each test pools of its own, away from the machine's.
    setupFiles: ['tests/support/matchers.ts', 'tests/support/pools.ts'],
    pool: 'forks',
    environment: 'node',
    slowTestThreshold: 100,
    testTimeout: 120_000,
  },
})
