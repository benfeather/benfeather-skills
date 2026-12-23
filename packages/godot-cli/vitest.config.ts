import { packageConfig } from '@benfeather-skills/vitest-setup'
import { mergeConfig } from 'vitest/config'

// Run through Bun (`bun --bun vitest`): the tool calls Bun's APIs.
export default mergeConfig(
  packageConfig({
    // support/pools.ts gives each test pools of its own, away from the machine's.
    setupFiles: ['tests/support/matchers.ts', 'tests/support/pools.ts'],
    // The tarball's own run (test:tarball) tests the packed package, not this checkout.
    exclude: ['tests/tarball.test.ts'],
  }),
  {
    test: {
      // Fails the run when a process it started outlives it.
      globalSetup: ['tests/support/leftovers.ts'],
      // Git reads no machine config, system or global, nor a parent git's -c: CI's runner has a
      // git-lfs filter there, which stores a test repo's files otherwise (#133). A test that needs
      // the filter sets it in its own repo (support/lfs-fixture.ts). Set here, in each test
      // process's starting environment, as Bun gives a spawn with no env of its own.
      env: {
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_PARAMETERS: '',
        GIT_CONFIG_COUNT: '0',
      },
    },
  },
)
