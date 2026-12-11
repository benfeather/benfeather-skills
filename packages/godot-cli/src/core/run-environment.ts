// The environment a check gives Godot, as a pass's key holds it: the .env files Bun loads in the
// checkout (godot-cli runs there, so Bun loads them under what the caller already set), the values
// of the keys they set, and the variables that choose what Godot runs. Any other inherited
// variable stays out of the key, so a pass is reused across agent sessions: a game that reads one
// (OS.get_environment) must set it in a .env file for a change to rerun its tests.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { present } from './narrow.ts'

type Env = Readonly<Record<string, string | undefined>>

/**
 * The .env files Bun loads for `env`'s NODE_ENV, lowest precedence first.
 * @param env - The environment it runs under.
 * @returns The .env files Bun loads for `env`'s NODE_ENV, lowest precedence first.
 */
const dotenvFiles = (env: Env): readonly string[] => {
  const mode =
    env['NODE_ENV'] === 'production' || env['NODE_ENV'] === 'test' ? env['NODE_ENV'] : 'development'
  const local = mode === 'test' ? [] : ['.env.local']
  return ['.env', `.env.${mode}`, ...local, `.env.${mode}.local`]
}

/** Godot-cli's variables that differ each run: its job, display and pinned tree. */
const perRun = /^GODOT_CLI_(?:JOB|JOB_DIR|JOB_MARKER|CONCLUDING_MERGE|PINNED_TREE|SCRIPT|DISPLAY)$/u

/**
 * The variables that choose what Godot runs: the engine, the whole-run cap and godot-cli's own.
 * @param key - The key.
 * @returns The variables that choose what Godot runs.
 */
const listed = (key: string) =>
  key === 'GODOT' ||
  key === 'CHECK_TEST_LIMIT' ||
  (key.startsWith('GODOT_CLI_') && !perRun.test(key))

/** An assignment's key in a .env file: `KEY=value`, `export KEY=value` or `KEY: value`. */
const assignment = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*[=:]/gmu

/**
 * The .env files Bun loads in the checkout at `root`, and their text.
 * @param root - The root folder.
 * @param env - The environment it runs under.
 * @returns The .env files Bun loads in the checkout at `root`, and their text.
 */
const dotenvTexts = (root: string, env: Env) =>
  dotenvFiles(env)
    .filter((name) => existsSync(join(root, name)))
    .map((name) => [name, readFileSync(join(root, name), 'utf8')] as const)

/**
 * The variables the .env files Bun loads in the checkout set.
 * @param root - The root folder.
 * @param env - The environment it runs under.
 * @returns The variables the .env files Bun loads in the checkout set.
 */
const dotenvKeys = (root: string, env: Env): Set<string> =>
  new Set(
    dotenvTexts(root, env).flatMap(([, text]) =>
      [...text.matchAll(assignment)].map((match) => present(match[1], "an assignment's key")),
    ),
  )

/**
 * The environment for a godot-cli run started in the checkout at `root`: `env` without what the
 * .env files Bun loads there set, so Bun loads their values rather than keeping the caller's.
 * @param root - The root folder.
 * @param env - The environment it runs under.
 * @returns The environment for a godot-cli run started in the checkout at `root`.
 */
export function checkoutEnv(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const own = dotenvKeys(root, env)
  return Object.fromEntries(Object.entries(env).filter(([key]) => !own.has(key)))
}

/**
 * The fingerprint of the environment Godot gets in a run in the checkout at `root`, for a pass's
 * key: the .env files Bun loads there, the values of the keys they set, and the listed variables.
 * @param root - The root folder.
 * @param env - The environment it runs under.
 * @returns The fingerprint of the environment Godot gets in a run in the checkout at `root`, for a
 *   pass's key.
 */
export function environmentKey(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const own = dotenvKeys(root, env)
  const variables = Object.entries(env)
    .filter(([key, value]) => value !== undefined && (own.has(key) || listed(key)))
    // Keys are unique, so none compare equal.
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
  return createHash('sha256')
    .update(JSON.stringify({ variables, dotenv: dotenvTexts(root, env) }))
    .digest('hex')
}
