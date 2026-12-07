import { access, cp, mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { type AgentShell, writeAgentShell } from './agent-shell.ts'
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
  /** The stub tools and variables the agent's shell gets. */
  readonly shell: AgentShell
}

/** A parent's login file, and the name the harness reads it by in its config directory. */
interface Login {
  readonly source: string
  readonly name: string
}

/** How a run authenticates: credential variables passed through, or else the parent's login. */
interface Credential {
  readonly vars: readonly string[]
  readonly login?: Login
}

/**
 * Reads a parent variable, counting an empty value as unset.
 *
 * @param env - The parent environment.
 * @param name - The variable.
 * @returns Its value, or undefined when unset or empty.
 */
function nonEmpty(env: SandboxRequest['parentEnv'], name: string): string | undefined {
  const value = env[name]
  return value === '' ? undefined : value
}

/**
 * Finds the harness's login file in the parent's config directory, where the harness itself
 * would look: its config variable, or else its directory under the parent's HOME.
 *
 * @param harness - The harness.
 * @param parentEnv - The parent environment.
 * @returns The login, or undefined when the harness has none or its file doesn't exist.
 */
async function parentLogin(
  harness: Harness,
  parentEnv: SandboxRequest['parentEnv'],
): Promise<Login | undefined> {
  const { loginFile, home } = harness
  const parentHome = nonEmpty(parentEnv, 'HOME')
  const configDir =
    nonEmpty(parentEnv, home.configVar) ??
    (parentHome === undefined ? undefined : join(parentHome, home.configDir))
  if (loginFile === undefined || configDir === undefined) return undefined
  const source = join(configDir, loginFile)
  const found = await access(source).then(
    () => true,
    () => false,
  )
  return found ? { source, name: loginFile } : undefined
}

/**
 * Picks the run's credential: any credential variable the parent sets, or else its login file.
 *
 * @param harness - The harness.
 * @param parentEnv - The parent environment.
 * @returns The credential.
 * @throws EvalsError `no-credential` when the parent has neither.
 */
async function findCredential(
  harness: Harness,
  parentEnv: SandboxRequest['parentEnv'],
): Promise<Credential> {
  const vars = harness.credentialVars.filter((name) => nonEmpty(parentEnv, name) !== undefined)
  if (vars.length > 0) return { vars }
  const login = await parentLogin(harness, parentEnv)
  if (login !== undefined) return { vars, login }
  const orLogin = harness.loginFile === undefined ? '' : ` or a login in ${harness.loginFile}`
  throw new EvalsError(
    'no-credential',
    `${harness.name} needs one of ${harness.credentialVars.join(', ')}${orLogin}`,
  )
}

/**
 * Builds a HOME holding only the condition's skills and instructions, laid out where the
 * harness reads them, and an environment that keeps the parent's tools and credential but
 * none of its config, session or HOME. Skills are copied with symlinks resolved, so every
 * path the agent opens lies inside the sandbox. With no credential variable set, the parent's
 * login file is linked into the config directory, so a refresh writes back to it. The agent's
 * shell gets the stub tools first on `PATH` and the variables, through the login files and the
 * harness's env file variable.
 *
 * @param request - The condition, harness, folder and parent environment.
 * @returns The sandbox.
 * @throws EvalsError `no-credential` when the parent has no credential variable or login file.
 */
export async function buildSandbox(request: SandboxRequest): Promise<Sandbox> {
  const { condition, harness, dir, parentEnv, shell } = request
  const credential = await findCredential(harness, parentEnv)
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
  const { login } = credential
  if (login !== undefined) await symlink(login.source, join(home, layout.configDir, login.name))
  const kept = [...KEPT_VARS, ...credential.vars].flatMap((name) => {
    const value = parentEnv[name]
    return value === undefined ? [] : [[name, value] as const]
  })
  const setup = await writeAgentShell(home, shell, parentEnv['PATH'])
  const env = {
    ...Object.fromEntries(kept),
    ...setup.env,
    HOME: home,
    [layout.configVar]: join(home, layout.configDir),
    ...(harness.envFileVar === undefined ? {} : { [harness.envFileVar]: setup.envFile }),
  }
  return { home, skillsRoot, env }
}
