import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'

import { configDefaults, defineConfig } from 'vitest/config'

// Run through Bun (`bun --bun vitest`): the package calls Bun's APIs.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'tests/tarball.test.ts'],
    // pools.ts gives each test pools of its own, away from the machine's.
    setupFiles: ['tests/pools.ts'],
    pool: 'forks',
    // The temp folder by its real path: macOS's /var/folders is a link to /private/var, which git
    // reports for a checkout made there, so a fixture's path and the path the package resolves
    // for it would differ only by the link
    env: { TMPDIR: realpathSync(tmpdir()) },
    environment: 'node',
    slowTestThreshold: 100,
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'json'],
      reportsDirectory: './.tmp/coverage',
      // The floor macOS reached when the suite moved from Dotfiles, which set none; a ratchet
      // towards the repo's 100%, never lowered
      thresholds: { statements: 90, branches: 76, functions: 95, lines: 91 },
    },
  },
})
