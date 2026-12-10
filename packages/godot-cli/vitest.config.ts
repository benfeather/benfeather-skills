import { packageConfig } from '@benfeather-skills/vitest-setup'

// Run through Bun (`bun --bun vitest`): the tool calls Bun's APIs.
export default packageConfig({
  // support/pools.ts gives each test pools of its own, away from the machine's.
  setupFiles: ['tests/support/matchers.ts', 'tests/support/pools.ts'],
  // The tarball's own run (test:tarball) tests the packed package, not this checkout.
  exclude: ['tests/tarball.test.ts'],
})
