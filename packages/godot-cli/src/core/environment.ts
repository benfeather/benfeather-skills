import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  admit,
  cleanEnv,
  git,
  run,
  runAdmitted,
  ToolError,
  type ProcessOptions,
  type ProcessResult,
  type Workspace,
} from 'dev-runtime'

import { config } from './config.ts'
import { desktopDisplay } from './desktop-display.ts'
import { checkoutEditors } from './editors.ts'
import { holderName, insideOf, readsImport, type AdmissionContext } from './engine-admission.ts'
import { engineClaims } from './engine-limits.ts'
import { flakeDir, flakeRef } from './flake.ts'
import { godotArgs } from './godot-args.ts'

export function versionAtLeast(actual: string, minimum: string): boolean {
  const a = actual.replace(/^v/u, '').split('.').map(Number)
  const b = minimum.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return true
}

export function assertBun(): void {
  if (!versionAtLeast(Bun.version, '1.4.0'))
    throw new ToolError('RUNTIME_TOO_OLD', `Bun >=1.4 is required; running ${Bun.version}.`)
}

/**
 * Whether operations enter the checkout's Nix dev shell: the profile asks for it (nix, or auto with
 * a flake), GODOT_DEV_NO_NIX doesn't turn it off, and they are not in it already. The dev shell
 * marks itself with GODOT_DEV_SHELL; IN_NIX_SHELL alone may be another project's shell, nix shell
 * or direnv's, without this flake's tools.
 */
export function usesNix(ws: Workspace): boolean {
  const { devShell } = config(ws)
  if ((process.env['GODOT_DEV_SHELL'] ?? '') !== '' || process.env['GODOT_DEV_NO_NIX'] === '1')
    return false
  if (devShell === 'none') return false
  return devShell === 'nix' || existsSync(join(flakeDir(ws), 'flake.nix'))
}

function envEntry(entry: string): [string, string] {
  const equal = entry.indexOf('=')
  return [entry.slice(0, equal), entry.slice(equal + 1)]
}

/** How `nix develop` enters the dev shell: its extra options, and what its failure says. */
type NixEntry = Readonly<{ options: readonly string[]; failure: string }>

const building: NixEntry = { options: [], failure: 'Cannot enter the pinned development shell.' }

// Options that keep `nix develop` from building the shell (locally or on a remote builder),
// substituting it, or rewriting flake.lock: an unbuilt shell or a stale lock fails at once. Nix has
// no switch against fetching a locked input's source missing from the store, so that may still
// download (a fresh clone, a nixpkgs bump).
const builtOnly: NixEntry = {
  options: [
    '--offline',
    '--no-update-lock-file',
    '--option',
    'max-jobs',
    '0',
    '--option',
    'builders',
    '',
  ],
  failure:
    'The pinned development shell is not built (or flake.lock is out of date), and this check never builds it or updates the lock: run a dev-shell operation (format, check) or `nix develop` in the checkout first.',
}

async function nixEnvironment(
  ws: Workspace,
  entry: NixEntry,
): Promise<Record<string, string | undefined>> {
  if (Bun.which('nix') === null)
    throw new ToolError(
      'DEVSHELL_UNAVAILABLE',
      'The project profile requires Nix, but nix is not installed.',
    )
  const proc = Bun.spawn(
    [
      'nix',
      'develop',
      flakeRef(flakeDir(ws)),
      ...entry.options,
      '--option',
      'warn-dirty',
      'false',
      '--command',
      'env',
      '-0',
    ],
    { cwd: ws.root, env: cleanEnv(), stdout: 'pipe', stderr: 'pipe' },
  )
  const [output, error, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0)
    throw new ToolError('DEVSHELL_UNAVAILABLE', entry.failure, error, { retryable: true })
  return Object.fromEntries(
    output
      .split('\0')
      .filter((entry) => entry !== '')
      .map((entry) => envEntry(entry)),
  )
}

/**
 * The environment of `ws`'s dev shell, entering Nix once per invocation, only for operations that
 * need external development tools (discovery, help, Markdown operations, job inspection and tests
 * work with Bun alone); the clean environment when the checkout uses no Nix.
 *
 * @param readOnly - For a read-only caller (doctor): take the shell only when it is built already,
 *   never building it or updating flake.lock (builtOnly), failing DEVSHELL_UNAVAILABLE otherwise.
 */
export function devEnvironment(
  ws: Workspace,
  { readOnly = false } = {},
): Promise<Record<string, string | undefined>> {
  if (!usesNix(ws)) return Promise.resolve(cleanEnv())
  return nixEnvironment(ws, readOnly ? builtOnly : building)
}

export function editorPids(ws: Workspace, windowed = false): number[] {
  if (process.platform !== 'linux') {
    // Registry is the portable source; Linux additionally detects an editor with a lost registry.
    return registryEditors(ws).map((entry) => entry.pid)
  }
  return checkoutEditors(ws.root, windowed)
}

export function registryEditors(ws: Workspace): { pid: number; port: number }[] {
  const data =
    process.platform === 'darwin'
      ? join(homedir(), 'Library/Application Support')
      : (process.env['XDG_DATA_HOME'] ?? join(homedir(), '.local/share'))
  const dir = join(data, 'godot-mcp-toolkit/entries')
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    try {
      const entry = JSON.parse(readFileSync(join(dir, name), 'utf8')) as {
        _key: string
        pid: number
        port: number
      }
      if (entry._key !== ws.root || entry.port <= 0) return []
      process.kill(entry.pid, 0)
      return [{ pid: entry.pid, port: entry.port }]
    } catch {
      return []
    }
  })
}

/**
 * Registered worktrees whose folder is empty, as a host's cleanup can leave them: `git worktree
 * remove` fails on one, having no `.git` to validate. One `git worktree add` is still filling is
 * left out.
 */
export function emptyWorktrees(ws: Workspace): string[] {
  if (!ws.hasGit) return []
  return git(ws.root, ['worktree', 'list', '--porcelain'])
    .split('\n\n')
    .flatMap((entry) => {
      const path = (entry.split('\n')[0] ?? '').replace(/^worktree /u, '')
      const empty = existsSync(path) && readdirSync(path).length === 0
      return empty && !entry.includes('\nlocked initializing') ? [path] : []
    })
}

/**
 * Godot's `--log-file` for an agent's run: its own log file beside `log`, the run's captured
 * output, or else the checkout's state folder. Without it every run writes and rotates user://logs,
 * the one folder a human's game shares, which keeps only debug/file_logging/max_log_files files; a
 * busy machine rotated a human's log away in seconds.
 */
export function engineLogArgs(ws: Workspace, log?: string): string[] {
  const file =
    log === undefined
      ? join(ws.state, 'engine.godot.log')
      : log.replace(/(?:\.log)?$/u, '.godot.log')
  return ['--log-file', file]
}

/**
 * `command` on a private network of its own, as admittedCommand wraps it inside the run's memory
 * scope (`unshare -r` cannot reach the user bus, so the scope goes outermost).
 *
 * @throws ToolError ISOLATION_UNAVAILABLE off Linux.
 */
export function privateCommand(command: readonly string[]): string[] {
  if (process.platform === 'linux')
    return [
      'unshare',
      '-rn',
      'sh',
      '-c',
      'ip link set lo up && exec "$@"',
      'godot-dev-private',
      ...command,
    ]
  throw new ToolError(
    'ISOLATION_UNAVAILABLE',
    'Network-isolated engine runs require Linux unshare; use a supported Linux runner.',
  )
}

/**
 * How long each `--version` probe may take, one try each: a loaded machine can stall Godot's start
 * past the first, so later tries wait longer.
 */
const versionProbeTimeoutsMs = [10_000, 30_000, 60_000] as const

/** How much of a failed probe's output its error keeps. */
const probeOutputLimit = 2000

/** The checks made or under way, by executable, minimum and PATH; concurrent callers share one. */
const engineChecks = new Map<string, Promise<void>>()

/**
 * Checks once per executable, minimum and PATH that the engine is new enough. A probe that times
 * out, fails or prints no version is retried with a longer timeout, then raises the retryable
 * ENGINE_VERSION_UNKNOWN; only a version read below the minimum is ENGINE_VERSION_UNSUPPORTED. A
 * failed check is forgotten, so the next call probes again.
 */
export async function checkEngine(
  ws: Workspace,
  executable: string,
  options: Omit<ProcessOptions, 'cwd'>,
  timeoutsMs: readonly number[] = versionProbeTimeoutsMs,
): Promise<void> {
  const { minimumVersion } = config(ws).engine
  const key = [executable, minimumVersion, options.env?.['PATH']].join('\0')
  const known = engineChecks.get(key)
  if (known) return known
  const check = (async () => {
    const version = await probeVersion(ws, executable, options, timeoutsMs)
    if (!versionAtLeast(version, minimumVersion))
      throw new ToolError('ENGINE_VERSION_UNSUPPORTED', `Godot >=${minimumVersion} is required.`, {
        executable,
        version,
      })
  })()
  engineChecks.set(key, check)
  try {
    await check
  } catch (error) {
    engineChecks.delete(key)
    throw error
  }
}

/** The engine's version as `--version` prints it, trying once per timeout. */
async function probeVersion(
  ws: Workspace,
  executable: string,
  options: Omit<ProcessOptions, 'cwd'>,
  timeoutsMs: readonly number[],
): Promise<string> {
  const attempts: ProbeAttempt[] = []
  for (const timeoutMs of timeoutsMs) {
    const result = await run([executable, '--version'], {
      cwd: ws.root,
      env: options.env ?? process.env,
      ...(options.signal ? { signal: options.signal } : {}),
      timeoutMs,
    })
    const version = /\d+\.\d+\.\d+/u.exec(result.output)?.[0]
    if (!result.timedOut && result.exitCode === 0 && version !== undefined) return version
    const { timedOut, exitCode } = result
    attempts.push({ timeoutMs, timedOut, exitCode, output: result.output.slice(-probeOutputLimit) })
  }
  throw new ToolError(
    'ENGINE_VERSION_UNKNOWN',
    `\`${executable} --version\` ${probeOutcome(attempts.at(-1))} (${attempts.length} tries); its version is unknown. Retry: a loaded machine can stall it.`,
    { executable, attempts },
    { retryable: true },
  )
}

/** One failed `--version` try: its timeout, how it ended and the end of its output. */
type ProbeAttempt = {
  readonly timeoutMs: number
  readonly timedOut: boolean
  readonly exitCode: number
  readonly output: string
}

/** How a failed probe's last try ended, in words. */
function probeOutcome(last: ProbeAttempt | undefined): string {
  if (last === undefined) return 'was not run'
  if (last.timedOut) return `timed out after ${last.timeoutMs} ms`
  return last.exitCode === 0 ? 'printed no version' : `exited ${last.exitCode}`
}

/** How engine() runs Godot: run's options but where and in what memory, which it decides. */
export type EngineOptions = Omit<ProcessOptions, 'cwd' | 'memory' | 'signal'>

/**
 * Runs Godot on `args` in the checkout, on a private network, admitted inside the context's
 * admission (insideOf): one engine, drawn or headless as `args` declare it (godotArgs), claiming
 * engine.headlessClaimGB headless or its whole limit drawn, and capped by it. Its timeout starts
 * once it is admitted, and its result's slotWaitMs is every admission wait before it.
 *
 * @param options - How to run it; `env` replaces the context's under the engine's own variables.
 */
export async function engine(
  ctx: AdmissionContext,
  args: readonly string[],
  options: EngineOptions = {},
): Promise<ProcessResult> {
  const { ws } = ctx
  const profile = config(ws)
  const env = options.env ?? ctx.env
  const executable = env['GODOT'] ?? process.env['GODOT'] ?? profile.engine.executable
  await checkEngine(ws, executable, { env, signal: ctx.signal })
  const command = [executable, ...engineLogArgs(ws, options.log), ...args]
  const claim = godotArgs(args).headless ? 'headless' : 'drawn'
  return admit(
    ws,
    {
      operation: holderName(ctx, 'engine'),
      engines: engineClaims(ws, 1, { claim }),
      readsImport: readsImport(ctx),
      queue: 'wait',
      inside: insideOf(ctx),
    },
    (held) =>
      runAdmitted(held, command, {
        killGraceMs: 10_000,
        ...options,
        cwd: ws.root,
        signal: ctx.signal,
        env: { ...env, ...profile.engine.environment, GODOT_MCP_RUNTIME: '0' },
        wrap: privateCommand,
      }),
  )
}

/**
 * The caller's environment, with the desktop session's display filled in from its sockets when it
 * names none, so a window opens on the live session (see desktopDisplay).
 *
 * @returns The environment, with WAYLAND_DISPLAY or DISPLAY set when a live socket was found.
 */
export async function desktopEnvironment(): Promise<Record<string, string | undefined>> {
  const env = cleanEnv()
  if ((env['DISPLAY'] ?? '') !== '' || (env['WAYLAND_DISPLAY'] ?? '') !== '') return env
  const runtime = env['XDG_RUNTIME_DIR'] ?? `/run/user/${process.getuid?.() ?? 1000}`
  return { ...env, ...(await desktopDisplay(runtime)) }
}
