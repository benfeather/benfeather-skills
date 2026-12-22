import { join } from 'node:path'

import {
  admit,
  run,
  runAdmitted,
  ToolError,
  type ProcessOptions,
  type ProcessResult,
  type Workspace,
  ownEnv,
} from '@benfeather-skills/engine-runtime'

import { config } from './config.ts'
import { holderName, insideOf, type AdmissionContext } from './engine-admission.ts'
import { engineClaims } from './engine-limits.ts'
import { engineVersion } from './engine-version.ts'
import { godotArgs } from './godot-args.ts'
import { godotDataEnvironment } from './godot-data.ts'
import { present } from './narrow.ts'
import { onPath } from './on-path.ts'

/**
 * The first major.minor[.patch] version in a program's `--version` output, as major.minor.patch: a
 * missing patch reads as 0, since Godot prints a .0 release as `4.8.stable`.
 * @param output - What the program printed.
 * @returns The version, or undefined when the output holds none.
 */
export function parseVersion(output: string): string | undefined {
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/u.exec(output)
  if (match === null) return undefined
  const [, major, minor, patch = '0'] = match
  return `${major}.${minor}.${patch}`
}

export function versionAtLeast(actual: string, minimum: string): boolean {
  const have = actual.replace(/^v/u, '').split('.').map(Number)
  for (const [index, want] of minimum.split('.').map(Number).entries()) {
    const part = have[index] ?? 0
    if (part !== want) return part > want
  }
  return true
}

/**
 * Fails a Bun older than godot-cli needs.
 *
 * @param version - The running Bun's version.
 */
export function assertBun(version: string): void {
  if (!versionAtLeast(version, '1.4.0'))
    throw new ToolError('RUNTIME_TOO_OLD', `Bun >=1.4 is required; running ${version}.`)
}

/**
 * Godot's `--log-file` for an agent's run: its own log file beside `log`, the run's captured
 * output, or else the checkout's state folder. This keeps the run's engine log with its output and
 * prevents Godot's automatic user:// log rotation from replacing earlier logs.
 * @param ws - The checkout.
 * @param log - The log file.
 * @returns Godot's `--log-file` for an agent's run.
 */
export function engineLogArgs(ws: Workspace, log?: string): string[] {
  const file =
    log === undefined
      ? join(ws.state, 'engine.godot.log')
      : log.replace(/(?:\.log)?$/u, '.godot.log')
  return ['--log-file', file]
}

/**
 * The macOS sandbox an engine run plays in: it reaches this machine's loopback and no other
 * address, nor the resolver. The last rule that matches wins.
 */
const loopbackOnly = [
  '(version 1)',
  '(allow default)',
  '(deny network-outbound)',
  '(allow network-outbound (remote ip "localhost:*") (remote unix-socket))',
  '(deny network-outbound (literal "/private/var/run/mDNSResponder"))',
  '(deny network-inbound)',
  '(allow network-inbound (local ip "localhost:*"))',
].join('')

/**
 * `command` kept off the network, as admittedCommand wraps it inside the run's memory scope: on
 * Linux, on a private network of its own; on macOS, which has none to give, on the machine's
 * loopback alone, so runs there share its ports. On Linux the command stays its own user, with the
 * capabilities that bring its loopback up: were it mapped to root, git in it would read every
 * file's owner as changed, read the whole checkout again and save the index under root, and the
 * run's closing mark would read it all once more (#213).
 *
 * @param command - The command.
 * @returns The texts.
 * @throws ToolError ISOLATION_UNAVAILABLE off Linux and macOS.
 */
export function privateCommand(command: readonly string[]): string[] {
  if (process.platform === 'linux')
    return [
      'unshare',
      '--map-current-user',
      '--keep-caps',
      '--net',
      'sh',
      '-c',
      'ip link set lo up && exec "$@"',
      'godot-cli-private',
      ...command,
    ]
  if (process.platform === 'darwin')
    return ['/usr/bin/sandbox-exec', '-p', loopbackOnly, ...command]
  throw new ToolError(
    'ISOLATION_UNAVAILABLE',
    `Engine runs are kept off the network by Linux's unshare or macOS's sandbox-exec; ${process.platform} has neither.`,
  )
}

/** Set for the command of a network run, whose private network an engine run inside it can join. */
export const networkVariable = 'GODOT_CLI_NETWORK'

/**
 * How long each `--version` probe may take, one try each: a loaded machine can stall Godot's start
 * past the first, so later tries wait longer.
 */
const versionProbeTimeoutsMs = [10_000, 30_000, 60_000] as const

/** How much of a failed probe's output its error keeps. */
const probeOutputLimit = 2000

/** The checks made or under way, by executable, minimum and PATH; concurrent callers share one. */
const engineChecks = new Map<string, Promise<string>>()

/**
 * Checks once per executable, minimum and PATH that the engine is new enough. A probe that times
 * out, fails or prints no version is retried with a longer timeout, then raises the retryable
 * ENGINE_VERSION_UNKNOWN; only a version read below the minimum is ENGINE_VERSION_UNSUPPORTED. A
 * failed check is forgotten, so the next call probes again. Later commands take a Godot binary's
 * version from the checkout's record while its file stays the same (engineVersion).
 * @param ws - The checkout.
 * @param executable - The executable.
 * @param options - Its options.
 * @param timeoutsMs - The timeouts ms.
 * @returns The engine's version, as major.minor.patch.
 */
export async function checkEngine(
  ws: Workspace,
  executable: string,
  options: Omit<ProcessOptions, 'cwd'>,
  timeoutsMs: readonly number[] = versionProbeTimeoutsMs,
): Promise<string> {
  const { minimumVersion } = config(ws).engine
  const key = [executable, minimumVersion, options.env?.['PATH']].join('\0')
  const known = engineChecks.get(key)
  if (known) return known
  const check = (async () => {
    const path = onPath(executable, options.env ?? ownEnv(), ws.root)
    const version = await engineVersion(ws, path, () =>
      probeVersion(ws, executable, options, timeoutsMs),
    )
    if (!versionAtLeast(version, minimumVersion))
      throw new ToolError('ENGINE_VERSION_UNSUPPORTED', `Godot >=${minimumVersion} is required.`, {
        executable,
        version,
      })
    return version
  })()
  engineChecks.set(key, check)
  try {
    return await check
  } catch (error) {
    engineChecks.delete(key)
    throw error
  }
}

/**
 * The engine's version as `--version` prints it, trying once per timeout.
 * @param ws - The checkout.
 * @param executable - The executable.
 * @param options - Its options.
 * @param timeoutsMs - The timeouts ms.
 * @returns The engine's version as `--version` prints it, trying once per timeout.
 */
async function probeVersion(
  ws: Workspace,
  executable: string,
  options: Omit<ProcessOptions, 'cwd'>,
  timeoutsMs: readonly number[],
): Promise<string> {
  const attempts: ProbeAttempt[] = []
  for (const timeoutMs of timeoutsMs) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try follows a timed-out one, with a longer timeout
    const result = await run([executable, '--version'], {
      cwd: ws.root,
      env: options.env ?? ownEnv(),
      ...(options.signal ? { signal: options.signal } : {}),
      timeoutMs,
    })
    const version = parseVersion(result.output)
    if (!result.timedOut && result.exitCode === 0 && version !== undefined) return version
    const { timedOut, exitCode } = result
    attempts.push({ timeoutMs, timedOut, exitCode, output: result.output.slice(-probeOutputLimit) })
  }
  throw new ToolError(
    'ENGINE_VERSION_UNKNOWN',
    `\`${executable} --version\` ${probeOutcome(present(attempts.at(-1), 'a probe'))} (${attempts.length} tries); its version is unknown. Retry: a loaded machine can stall it.`,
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

/**
 * How a failed probe's last try ended, in words.
 * @param last - The last.
 * @returns How a failed probe's last try ended, in words.
 */
function probeOutcome(last: ProbeAttempt): string {
  if (last.timedOut) return `timed out after ${last.timeoutMs} ms`
  return last.exitCode === 0 ? 'printed no version' : `exited ${last.exitCode}`
}

/**
 * The Godot a run in `env` starts.
 * @param ws - The checkout.
 * @param env - The environment.
 * @returns The executable.
 */
const executableIn = (ws: Workspace, env: Readonly<NodeJS.ProcessEnv>): string =>
  env['GODOT'] ?? ownEnv()['GODOT'] ?? config(ws).engine.executable

/**
 * The version of the Godot a run in `env` starts, checked as every engine run's is (checkEngine).
 * @param ctx - The operation's context.
 * @param env - The environment.
 * @returns The version, as major.minor.patch.
 */
export const checkedVersion = (
  ctx: Pick<AdmissionContext, 'ws' | 'signal'>,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string> => checkEngine(ctx.ws, executableIn(ctx.ws, env), { env, signal: ctx.signal })

/**
 * How engine() runs Godot: run's options but where and in what memory, which it decides; with
 * `joinsNetwork`, on the enclosing network run's network, if it's inside one.
 */
export type EngineOptions = Omit<ProcessOptions, 'cwd' | 'memory' | 'signal'> &
  Readonly<{ joinsNetwork?: boolean }>

/**
 * Runs Godot on `args` in the checkout, on a private network (EngineOptions), admitted inside the
 * context's admission (insideOf): one engine, drawn or headless as `args` declare it (godotArgs), claiming
 * engine.headlessClaimGB headless or its whole limit drawn, and capped by it. Its timeout starts
 * once it is admitted, and its result's slotWaitMs is every admission wait before it.
 *
 * @param ctx - The operation's context.
 * @param args - The arguments.
 * @param options - How to run it; `env` replaces the context's under the engine's own variables.
 * @returns The process result.
 */
export async function engine(
  ctx: AdmissionContext,
  args: readonly string[],
  options: EngineOptions = {},
): Promise<ProcessResult> {
  const { ws } = ctx
  const profile = config(ws)
  const env = options.env ?? ctx.env
  await checkedVersion(ctx, env)
  const executable = executableIn(ws, env)
  const command = [executable, ...engineLogArgs(ws, options.log), ...args]
  const claim = godotArgs(args).headless ? 'headless' : 'drawn'
  const { joinsNetwork = false, ...launch } = options
  const isInNetwork = joinsNetwork && env[networkVariable] !== undefined
  return admit(
    ws,
    {
      operation: holderName(ctx, 'engine'),
      engines: engineClaims(ws, 1, { claim }),
      signal: ctx.signal,
      inside: insideOf(ctx),
    },
    (held) =>
      runAdmitted(held, command, {
        killGraceMs: 10_000,
        ...launch,
        cwd: ws.root,
        signal: ctx.signal,
        env: {
          ...env,
          ...profile.engine.environment,
          ...godotDataEnvironment(ws),
          GODOT_MCP_RUNTIME: '0',
        },
        wrap: isInNetwork ? undefined : privateCommand,
      }),
  )
}
