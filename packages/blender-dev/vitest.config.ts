import { packageConfig } from '@benfeather-skills/vitest-setup'

// Run through Bun (`bun --bun vitest`): the package calls Bun's APIs.
export default packageConfig({
  // pools.ts gives each test pools of its own, away from the machine's.
  setupFiles: ['tests/pools.ts'],
  // The tarball's own run (test:tarball) tests the packed package, not this checkout
  exclude: ['tests/tarball.test.ts'],
  // The floor macOS reached when the suite moved from Dotfiles, which set none; a ratchet
  // towards the repo's 100%, never lowered
  floor: { statements: 96, branches: 90, functions: 98, lines: 97 },
})
