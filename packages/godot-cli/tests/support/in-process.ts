// Runs an operation in the test's own process, as the CLI would under a given environment, so
// coverage sees the operation's code; a CLI child process hides it.
import type { Result } from '@benfeather-skills/engine-runtime'
import { ownEnv } from '@benfeather-skills/engine-runtime'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'

await loadOperations()
await import('../../src/extensions/merge/index.ts')

// For a test that runs operations under its own environment: from here, they are loaded first.
export { execute }

/** An environment an operation runs under, in place of the test's own. */
export type Env = Readonly<Record<string, string | undefined>>

function replaceEnv(env: Env): void {
  for (const key of Object.keys(ownEnv())) if (!(key in env)) Reflect.deleteProperty(ownEnv(), key)
  for (const [key, value] of Object.entries(env))
    if (value === undefined) Reflect.deleteProperty(ownEnv(), key)
    else ownEnv()[key] = value
}

/**
 * The operation's result, run in cwd with process.env set to env for the run.
 * @param cwd - The folder it runs in.
 * @param name - The name.
 * @param input - The input.
 * @param env - The environment it runs under.
 * @returns The operation's result, run in cwd with process.env set to env for the run.
 */
export async function inProcess(
  cwd: string,
  name: string,
  input: unknown,
  env: Env,
): Promise<Result> {
  const saved = { ...ownEnv() }
  replaceEnv(env)
  try {
    return await execute(name, input, cwd)
  } finally {
    replaceEnv(saved)
  }
}
