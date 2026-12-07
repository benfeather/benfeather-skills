// Test isolation for the tools' suites: each test gets fresh directories for the variables that
// would otherwise point at the machine's own state (the slot pools, a cache), so a test never
// shares them with a real run or a sibling test.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ownEnv } from './own-env.ts'

/**
 * Removes the scratch directories `dirs`.
 * @param dirs - The folders.
 */
function remove(dirs: readonly string[]): void {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
}

/** A test file's private directories: made before each test, and removed after it and the file. */
export type TestIsolation = {
  readonly fresh: () => void
  readonly clean: () => void
  readonly close: () => void
}

/**
 * Private directories for each test, one per variable, under the suite's scratch directory. The
 * variables point at the file's own directories from the call on, so code that reads them while the
 * file loads (an environment copied at module level, a `beforeAll`) never reaches the machine's.
 * Call it from a setup file; pass `fresh` to `beforeEach`, `clean` to `afterEach` and `close` to
 * `afterAll`.
 *
 * @param suite - The suite's name, which names its scratch directory
 * @param variables - The environment variables to point at a fresh directory each test
 * @returns The hooks that make and remove them
 */
export function isolateTests(suite: string, variables: readonly string[]): TestIsolation {
  const scratch = join(tmpdir(), `${suite}-tests`)
  const point = (): string[] => {
    mkdirSync(scratch, { recursive: true })
    return variables.map((variable) => {
      const dir = mkdtempSync(join(scratch, `${variable.toLowerCase()}-`))
      ownEnv()[variable] = dir
      return dir
    })
  }
  const file = point()
  let test: string[] = []
  return {
    fresh() {
      test = point()
    },
    clean() {
      remove(test)
    },
    close() {
      remove(file)
    },
  }
}
