import { cp, mkdir, realpath, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { EvalsError } from './evals-error.ts'
import type { Harness } from './harness.ts'
import type { Condition } from './load-condition.ts'

/** Parent variables a run keeps: what finds programs, sets the locale and reaches TLS roots. */
const KEPT_VARS = [
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TMPDIR',
  'USER',
  'LOGNAME',
  'SHELL',
  'SSL_CERT_FILE',
  'NIX_SSL_CERT_FILE',
]

/** A HOME holding only a condition, and the environment that points a harness at it. */
export interface Sandbox {
  readonly home: string
  /** Where the condition's skills sit, as the agent sees them. */
  readonly skillsRoot: string
  readonly env: Readonly<Record<string, string>>
}

/** What a sandbox is built from. */
export interface SandboxRequest {
  readonly condition: Condition
  readonly harness: Harness
  /** An empty or missing folder to build the sandbox in. */
  readonly dir: string
  /** The environment the harness would otherwise inherit. */
  readonly parentEnv: Readonly<Record<string, string | undefined>>
}

/**
 * Builds a HOME holding only the condition's skills and instructions, laid out where the
 * harness reads them, and an environment that keeps the parent's tools and credential but
 * none of its config, session or HOME. Skills are copied with symlinks resolved, so every
 * path the agent opens lies inside the sandbox.
 *
 * @param request - The condition, harness, folder and parent environment.
 * @returns The sandbox.
 * @throws EvalsError `no-credential` when the parent has none of the harness's credential variables.
 */
export async function buildSandbox(request: SandboxRequest): Promise<Sandbox> {
  const { condition, harness, dir, parentEnv } = request
  const credentials = harness.credentialVars.filter((name) => (parentEnv[name] ?? '') !== '')
  if (credentials.length === 0) {
    throw new EvalsError(
      'no-credential',
      `${harness.name} needs one of ${harness.credentialVars.join(', ')}`,
    )
  }
  await mkdir(dir, { recursive: true })
  const home = await realpath(dir)
  const layout = harness.home
  const skillsRoot = join(home, layout.skillsDir)
  await mkdir(join(home, layout.configDir), { recursive: true })
  await mkdir(skillsRoot, { recursive: true })
  const files = Object.entries({
    ...layout.files,
    [layout.instructionsFile]: condition.instructions,
  })
  await Promise.all([
    ...condition.skills.map((skill) =>
      cp(join(condition.skillsDir, skill), join(skillsRoot, skill), {
        recursive: true,
        dereference: true,
      }),
    ),
    ...files.map(async ([path, text]) => {
      await mkdir(dirname(join(home, path)), { recursive: true })
      await writeFile(join(home, path), text)
    }),
  ])
  const kept = [...KEPT_VARS, ...credentials].flatMap((name) => {
    const value = parentEnv[name]
    return value === undefined ? [] : [[name, value] as const]
  })
  const env = {
    ...Object.fromEntries(kept),
    HOME: home,
    [layout.configVar]: join(home, layout.configDir),
  }
  return { home, skillsRoot, env }
}
