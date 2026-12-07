import { packageConfig } from '@benfeather-skills/vitest-setup'

// Run through Bun (`bun --bun vitest`): the package calls Bun's APIs.
export default packageConfig({
  // pools.ts gives each test pools of its own, away from the machine's.
  setupFiles: ['tests/pools.ts'],
  // The floor macOS reaches; a ratchet towards the repo's 100%, never lowered
  floor: { statements: 81, branches: 73, functions: 82, lines: 82 },
})
