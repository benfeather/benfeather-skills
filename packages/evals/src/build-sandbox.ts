import { access, cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { type AgentShell, writeAgentShell } from './agent-shell.ts'
import { EvalsError } from './evals-error.ts'
import type { Exec } from './exec.ts'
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

/** How long a harness's settle probe may run. */
const PROBE_TIMEOUT_MS = 60 * 1000

/** Files by path relative to a HOME. */
export type HomeFiles = Readonly<Record<string, string>>

/** A HOME holding only a condition, and the environment that points a harness at it. */
export interface Sandbox {
  readonly home: string
  /** Where the condition's skills sit, as the agent sees them. */
  readonly skillsRoot: string
  readonly env: Readonly<Record<string, string>>
  /** Whether the harness runs on the parent's login file, linked into the config directory. */
  readonly usesLogin: boolean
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
  /** The harness's fixed files, as {@link settleFiles} returns them; its `home.files` when omitted. */
  readonly files?: HomeFiles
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
 * Picks the parent variables a run keeps, plus any named.
 *
 * @param parentEnv - The parent environment.
 * @param extra - More variables to keep, such as credentials.
 * @returns The kept variables that are set.
 */
function keptVars(
  parentEnv: SandboxRequest['parentEnv'],
  extra: readonly string[],
): Record<string, string> {
  return Object.fromEntries(
    [...KEPT_VARS, ...extra].flatMap((name) => {
      const value = parentEnv[name]
      return value === undefined ? [] : [[name, value] as const]
    }),
  )
}

/**
 * Writes files into a HOME, making their folders.
 *
 * @param home - The HOME.
 * @param files - The files, by path relative to it.
 */
async function writeHomeFiles(home: string, files: HomeFiles): Promise<void> {
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(home, path)), { recursive: true })
      await writeFile(join(home, path), text)
    }),
  )
}

/**
 * Settles the harness's fixed files against the installed CLI: its `settle` probe runs in a
 * scratch HOME holding only `home.files`, with the parent's tools but no credential, so what the
 * CLI reports loading there is its own.
 *
 * @param harness - The harness.
 * @param skills - The condition's skills, which must stay on.
 * @param parentEnv - The environment the harness would otherwise inherit.
 * @param exec - Runs the probe.
 * @returns The fixed files a sandbox gets; `home.files` when the harness has no `settle`.
 * @throws EvalsError `no-credential` when the parent has no credential for the harness, before
 * any probe runs, or `bad-condition` when the defaults can't be switched off without one of the
 * skills.
 */
export async function settleFiles(
  harness: Harness,
  skills: readonly string[],
  parentEnv: SandboxRequest['parentEnv'],
  exec: Exec,
): Promise<HomeFiles> {
  await findCredential(harness, parentEnv)
  if (harness.settle === undefined) return harness.home.files
  const home = await realpath(await mkdtemp(join(tmpdir(), 'evals-probe-')))
  try {
    const layout = harness.home
    await mkdir(join(home, layout.configDir), { recursive: true })
    await writeHomeFiles(home, layout.files)
    const env = {
      ...keptVars(parentEnv, []),
      ...harness.env,
      HOME: home,
      [layout.configVar]: join(home, layout.configDir),
    }
    return await harness.settle(
      (command) => exec(command, { cwd: home, env, timeoutMs: PROBE_TIMEOUT_MS }),
      skills,
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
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
  const { condition, harness, dir, parentEnv, shell, files = harness.home.files } = request
  const credential = await findCredential(harness, parentEnv)
  await mkdir(dir, { recursive: true })
  const home = await realpath(dir)
  const layout = harness.home
  const skillsRoot = join(home, layout.skillsDir)
  await mkdir(join(home, layout.configDir), { recursive: true })
  await mkdir(skillsRoot, { recursive: true })
  await Promise.all([
    ...condition.skills.map((skill) =>
      cp(join(condition.skillsDir, skill), join(skillsRoot, skill), {
        recursive: true,
        dereference: true,
      }),
    ),
    writeHomeFiles(home, { ...files, [layout.instructionsFile]: condition.instructions }),
  ])
  const { login } = credential
  if (login !== undefined) await symlink(login.source, join(home, layout.configDir, login.name))
  const setup = await writeAgentShell(home, shell, parentEnv['PATH'])
  const env = {
    ...keptVars(parentEnv, credential.vars),
    ...harness.env,
    ...setup.env,
    HOME: home,
    [layout.configVar]: join(home, layout.configDir),
    ...(harness.envFileVar === undefined ? {} : { [harness.envFileVar]: setup.envFile }),
  }
  return { home, skillsRoot, env, usesLogin: login !== undefined }
}
