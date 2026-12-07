import { packageConfig } from './src/config.ts'

export default packageConfig({
  setupFiles: [],
  // Bun loads a preload before any plugin can serve it as a coverage build, and Vitest loads a
  // coverage provider through its own module runner, which no Bun plugin sees;
  // tests/coverage-run.test.ts runs all three end to end
  unmeasured: ['src/child-coverage.ts', 'src/coverage-module.ts', 'src/coverage-provider.ts'],
})
