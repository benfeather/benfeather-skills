import { packageConfig } from '@benfeather-skills/vitest-setup'

// Run through Bun (`bun --bun vitest`): the tool calls Bun's APIs.
export default packageConfig({
  // support/pools.ts gives each test pools of its own, away from the machine's.
  setupFiles: ['tests/support/matchers.ts', 'tests/support/pools.ts'],
  // Floors at the suite's macOS figures as godot-dev moved here, its Linux-only tests skipped: #93
  // raises them to 100%.
  floors: { statements: 80, branches: 75, functions: 82, lines: 81 },
})
