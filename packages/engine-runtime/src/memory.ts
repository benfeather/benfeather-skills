// Engine memory: what an engine run may hold, the systemd scope that backs the watchdog
// (memory-watch.ts) with the kernel, and the floor of available memory an engine run needs to start
// (memory-floor.ts waits for it). Each tool sets the numbers (godot-cli's engine.memoryGB, blender-cli's
// BLENDER_CLI_MEMORY_GB); the machine's memory is one, so the floor is checked against it all.

import { readFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'

import { ownEnv } from './own-env.ts'
import { ToolError } from './tool-error.ts'
import { darwinAvailableBytes } from './vm-stat.ts'

/** Bytes in a gigabyte (GiB), the unit of every memory setting. */
export const gib = 2 ** 30

/** What the machine keeps outside engine runs by default: the desktop, the tools, the rest. */
export const memoryReserveBytes = 4 * gib

/**
 * Gigabytes, to two decimal places: a limit in tests is a fraction of one.
 * @param bytes - The memory.
 * @returns The gigabytes.
 */
export const gigabytes = (bytes: number): number => Math.round((bytes / gib) * 100) / 100

/** The headroom a learned peak is claimed with, as the scope's MemoryMax sits over the limit. */
export const peakHeadroom = 1.25

/** The step in GB a learned claim is rounded up to. */
export const claimStepGB = 0.5

/**
 * What a process whose recent runs peaked at `peakGB` claims, in GB: that peak with peakHeadroom,
 * rounded up to claimStepGB, and at least one step.
 * @param peakGB - The recent peak.
 * @returns The claim.
 */
export function learnedClaimGB(peakGB: number): number {
  // Two decimals first, so float noise (2.4 * 1.25) never rounds a step up.
  const wanted = Math.round(peakGB * peakHeadroom * 100) / 100
  return Math.max(claimStepGB, Math.ceil(wanted / claimStepGB) * claimStepGB)
}

/**
 * What a run's processes may hold resident, each one and all of them together (the limit the
 * watchdog and the scope enforce); what the run claims of the machine's engine memory, the use it
 * is expected to reach, at most the limit; the setting that raises the limit, for messages; the
 * tool whose run it is, which names its systemd scope; and the machine's memory floor, under which
 * the watchdog stops a run grown past its claim (memory-watch.ts), when the tool sets one.
 */
export interface MemoryLimit {
  readonly processBytes: number
  readonly totalBytes: number
  readonly claimBytes: number
  readonly setting: string
  readonly owner: string
  readonly floor?: Readonly<MemoryFloor> | undefined
}

/**
 * What a limit is named by, its floor, and the GB each process is expected to hold when that is
 * less: one number for every process, or one a process.
 */
export type MemoryLimitOptions = Readonly<
  Pick<MemoryLimit, 'setting' | 'owner' | 'floor'> & {
    claimGB?: number | readonly number[] | undefined
  }
>

/**
 * The limit of a run of `copies` processes, each held to `gb` resident, the run to their sum;
 * undefined when `gb` is 0, which turns the limit off. Each process claims its `options.claimGB`
 * (one number for all, or one a process; a positive number, at most `gb`), else the whole limit.
 * @param gb - Each process's limit.
 * @param copies - How many processes.
 * @param options - Their claims, the setting's name, the tool and the floor.
 * @returns The limit, or undefined.
 */
export function memoryLimit(
  gb: number,
  copies: number,
  options: MemoryLimitOptions,
): MemoryLimit | undefined {
  if (gb <= 0) return undefined
  const { claimGB, ...names } = options
  const processBytes = Math.round(gb * gib)
  const claim = (each: number | undefined): number =>
    each !== undefined && each > 0 ? Math.min(Math.round(each * gib), processBytes) : processBytes
  const each = Array.from({ length: copies }, (_, i) =>
    claim(typeof claimGB === 'number' || claimGB === undefined ? claimGB : claimGB[i]),
  )
  return {
    processBytes,
    totalBytes: processBytes * copies,
    claimBytes: each.reduce((sum, bytes) => sum + bytes, 0),
    ...names,
  }
}

/** The systemd-run flags that place a scope beside the caller's, whichever this systemd takes. */
let scopeFlags: readonly string[] | null | undefined

/**
 * The systemd-run flags that work here, probed once a process: a scope in the caller's own slice
 * (systemd 254+), else in the user manager's default one; null without systemd-run, a reachable
 * user manager or cgroup memory control. The run's environment must reach the user bus
 * (XDG_RUNTIME_DIR or DBUS_SESSION_BUS_ADDRESS), as `unshare -r` cannot: the scope goes outermost.
 * @param env - The environment the probe runs in.
 * @returns The flags, or null.
 */
function systemdScope(env: Readonly<Record<string, string | undefined>>): readonly string[] | null {
  if (scopeFlags !== undefined) return scopeFlags
  scopeFlags = null
  if (
    process.platform !== 'linux' ||
    Bun.which('systemd-run', { PATH: env['PATH'] ?? '' }) === null
  )
    return scopeFlags
  for (const flags of [['--slice-inherit'], []]) {
    const probe = Bun.spawnSync(
      ['systemd-run', '--user', '--scope', '--quiet', ...flags, '-p', 'MemoryMax=256M', 'true'],
      { env: { ...env }, stdout: 'ignore', stderr: 'ignore' },
    )
    if (probe.exitCode === 0) {
      scopeFlags = flags
      break
    }
  }
  return scopeFlags
}

/**
 * Whether systemd backs a memory limit with a scope here, for doctor: `systemd` or `watchdog only`.
 * @param env - The environment the probe runs in.
 * @returns The support.
 */
export function scopeSupport(env: Readonly<Record<string, string | undefined>>): string {
  return systemdScope(env) === null ? 'watchdog only' : 'systemd'
}

let scopes = 0

/**
 * The most a scope's MemoryMax may be on a machine of `ram` bytes: its RAM less the reserve (half
 * its RAM on one under twice the reserve), so a run that outgrows it is killed at its own scope,
 * not by the system's OOM killer, which may pick another agent's run.
 * @param ram - The machine's RAM.
 * @returns The ceiling in bytes.
 */
export const scopeCeiling = (ram: number = totalmem()): number =>
  Math.max(ram - memoryReserveBytes, Math.round(ram / 2))

/**
 * `command` in a transient systemd scope of its own whose MemoryMax is a quarter above the run's
 * total limit, at most scopeCeiling, and which may not swap, so a run that outgrows its limit
 * faster than the watchdog looks is killed by the kernel, not left to thrash the machine. The
 * command alone where systemd cannot give one: the watchdog still stands.
 * @param command - The command.
 * @param limit - The run's limit, if any.
 * @param env - The environment the probe runs in.
 * @returns The command in its scope, or as it was.
 */
export function memoryScope(
  command: readonly string[],
  limit?: Readonly<MemoryLimit>,
  env: Readonly<Record<string, string | undefined>> = ownEnv(),
): string[] {
  const flags = limit ? systemdScope(env) : null
  if (!limit || flags === null) return [...command]
  scopes += 1
  const max = Math.min(Math.round(limit.totalBytes * 1.25), scopeCeiling())
  return [
    'systemd-run',
    '--user',
    '--scope',
    '--quiet',
    ...flags,
    `--unit=${limit.owner}-${process.pid}-${scopes}`,
    '-p',
    `MemoryMax=${max}`,
    '-p',
    'MemorySwapMax=0',
    '--',
    ...command,
  ]
}

/** A scope's peak at or above this share of its MemoryMax reached it: the kernel counts in pages. */
const reachedShare = 0.98

/**
 * A failed scope's Result and MemoryPeak in bytes (undefined where this systemd keeps none), read
 * and then cleared off the user manager.
 * @param scope - The scope's unit.
 * @param env - The environment that reaches the user manager.
 * @returns The result and the peak.
 */
function endedScope(
  scope: string,
  env: Readonly<Record<string, string | undefined>>,
): { result: string | undefined; peak: number | undefined } {
  const shown = Bun.spawnSync(
    ['systemctl', '--user', 'show', '-p', 'Result', '-p', 'MemoryPeak', scope],
    { env: { ...env }, stdout: 'pipe', stderr: 'ignore' },
  )
  Bun.spawnSync(['systemctl', '--user', 'reset-failed', scope], {
    env: { ...env },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  const value = (name: string): string | undefined =>
    new RegExp(`^${name}=(.*)$`, 'mu').exec(shown.stdout.toString())?.[1]?.trim()
  const peak = value('MemoryPeak')
  return {
    result: value('Result'),
    peak: peak !== undefined && /^\d+$/u.test(peak) ? Number(peak) : undefined,
  }
}

/**
 * The MEMORY_LIMIT error of a run `command` (from memoryScope) whose scope the kernel's OOM killer
 * ended, read from and then cleared off the failed scope; undefined for any other run. Its
 * MemoryPeak tells the two kills apart: at its MemoryMax the run outgrew its limit faster than the
 * watchdog measures; under it the machine ran out first and the system's OOM killer chose the run.
 * Without a MemoryPeak (an older systemd) the message names both. `env` is where systemctl is
 * found.
 * @param command - The run's command, from memoryScope.
 * @param limit - The run's limit.
 * @param env - The environment that reaches the user manager.
 * @returns MEMORY_LIMIT, or undefined.
 */
export function scopeVerdict(
  command: readonly string[],
  limit: Readonly<MemoryLimit>,
  env: Readonly<Record<string, string | undefined>> = ownEnv(),
): ToolError | undefined {
  const unit = command.find((arg) => arg.startsWith('--unit='))?.slice('--unit='.length)
  if (command[0] !== 'systemd-run' || unit === undefined) return undefined
  const scope = `${unit}.scope`
  const { result, peak } = endedScope(scope, env)
  if (result !== 'oom-kill') return undefined
  const max = gigabytes(
    Number(command.find((arg) => arg.startsWith('MemoryMax='))?.slice('MemoryMax='.length)),
  )
  const details = {
    scope,
    memoryMaxGB: max,
    ...(peak === undefined ? {} : { memoryPeakGB: gigabytes(peak) }),
  }
  const outgrew = `it outgrew its limit (${limit.setting}) faster than the watchdog measures`
  const message =
    peak === undefined
      ? `The kernel's OOM killer ended the run: either it reached its systemd scope's MemoryMax of ${max} GB, as ${outgrew}, or the machine ran out of memory first.`
      : gigabytes(peak) < max * reachedShare
        ? `The machine ran out of memory before the run reached its systemd scope's MemoryMax of ${max} GB (it peaked at ${gigabytes(peak)} GB), and the system's OOM killer ended it: the runs on the machine together held more than it has.`
        : `The kernel killed the run at its systemd scope's MemoryMax of ${max} GB: ${outgrew}.`
  return new ToolError('MEMORY_LIMIT', message, details)
}

/**
 * Bytes of memory the machine can give a new run without swapping: MemAvailable on Linux (from
 * `meminfo`, /proc/meminfo), free and reclaimable pages on macOS (vm_stat), else the runtime's free
 * memory.
 * @param meminfo - The meminfo file.
 * @returns The bytes.
 */
export function availableBytes(meminfo = '/proc/meminfo'): number {
  if (process.platform === 'linux') {
    try {
      const kb = /^MemAvailable:\s+(\d+)/mu.exec(readFileSync(meminfo, 'utf8'))?.[1]
      if (kb !== undefined) return Number(kb) * 1024
    } catch {
      /* No /proc: fall back on the runtime's figure. */
    }
  }
  if (process.platform === 'darwin') return darwinAvailableBytes() ?? freemem()
  return freemem()
}

/** The machine's memory floor as a tool sets it: its GB, its setting's name, and what to run then. */
export interface MemoryFloor {
  readonly floorGB: number
  readonly setting: string
  readonly advice: string
}
