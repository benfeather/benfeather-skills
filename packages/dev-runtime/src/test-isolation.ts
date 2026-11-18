// Test isolation for the tools' suites: each test gets fresh directories for the variables that
// would otherwise point at the machine's own state (the slot pools, a cache), so a test never
// shares them with a real run or a sibling test.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A test's private directories: made before it, removed after it. */
export type TestIsolation = {
  readonly fresh: () => void
  readonly clean: () => void
}

/**
 * Private directories for each test, one per variable, under the suite's scratch directory. Pass
 * `fresh` to `beforeEach` and `clean` to `afterEach`.
 *
 * @param suite - The suite's name, which names its scratch directory
 * @param variables - The environment variables to point at a fresh directory each test
 * @returns The hooks that make and remove them
 */
export function isolateTests(suite: string, variables: readonly string[]): TestIsolation {
  const scratch = join(tmpdir(), `${suite}-tests`)
  return {
    fresh() {
      mkdirSync(scratch, { recursive: true })
      for (const variable of variables) {
        process.env[variable] = mkdtempSync(join(scratch, `${variable.toLowerCase()}-`))
      }
    },
    clean() {
      for (const variable of variables) {
        const dir = process.env[variable]
        if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
      }
    },
  }
}
