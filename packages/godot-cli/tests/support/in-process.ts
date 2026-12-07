// Runs an operation in the test's own process, as the CLI would under a given environment, so
// coverage sees the operation's code; a CLI child process hides it.
import '../../src/registry.ts'
import '../../src/extensions/merge/index.ts'
import type { Result } from '@benfeather-skills/engine-runtime'

import { execute } from '../../src/core/operations.ts'

/** An environment an operation runs under, in place of the test's own. */
export type Env = Readonly<Record<string, string | undefined>>

function replaceEnv(env: Env): void {
  for (const key of Object.keys(process.env))
    if (!(key in env)) Reflect.deleteProperty(process.env, key)
  for (const [key, value] of Object.entries(env))
    if (value === undefined) Reflect.deleteProperty(process.env, key)
    else process.env[key] = value
}

/** The operation's result, run in cwd with process.env set to env for the run. */
export async function inProcess(
  cwd: string,
  name: string,
  input: unknown,
  env: Env,
): Promise<Result> {
  const saved = { ...process.env }
  replaceEnv(env)
  try {
    return await execute(name, input, cwd)
  } finally {
    replaceEnv(saved)
  }
}
