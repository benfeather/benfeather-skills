// Engine memory: what an engine run may hold (engine.memoryGB), the systemd scope that backs the
// watchdog (memory-watch.ts) with the kernel, and the floors under which engine runs refuse to start.

import { readFileSync } from 'node:fs'
import { freemem } from 'node:os'

import { config, defaultMemoryFloorGB, defaultMemoryGB } from './config.ts'
import { ToolError, type Workspace } from './context.ts'
import { assertDiskRoom } from './disk.ts'

const gib = 2 ** 30

/** Gigabytes, to two decimal places: a limit in tests is a fraction of one. */
export const gigabytes = (bytes: number): number => Math.round((bytes / gib) * 100) / 100

/** What a run's processes may hold resident: each one, and all of them together. */
export interface MemoryLimit {
  readonly processBytes: number
  readonly totalBytes: number
}

/** The per-process limit in GB and where it came from: GODOT_DEV_MEMORY_GB or engine.memoryGB. */
function memorySetting(ws: Workspace): { gb: number; source: string } {
  const forced = process.env['GODOT_DEV_MEMORY_GB'] ?? ''
  if (forced !== '' && Number.isFinite(Number(forced)) && Number(forced) >= 0)
    return { gb: Number(forced), source: 'GODOT_DEV_MEMORY_GB' }
  return { gb: config(ws).engine.memoryGB, source: 'engine.memoryGB' }
}

/**
 * The limit of an engine run of `copies` Godot processes: each holds at most the per-process
 * setting, and the run that sum. Undefined when the setting is 0, which turns the limit off.
 */
export function engineMemory(ws: Workspace, copies = 1): MemoryLimit | undefined {
  const { gb } = memorySetting(ws)
  if (gb <= 0) return undefined
  const processBytes = Math.round(gb * gib)
  return { processBytes, totalBytes: processBytes * copies }
}

/** An operation's description, with what holds of its memory when it runs Godot (needs.memory). */
export function withMemoryNote(description: string, needs?: Readonly<RoomNeeds>): string {
  if (needs?.memory !== true) return description
  return `${description} Each Godot process may hold engine.memoryGB resident (default ${defaultMemoryGB}; GODOT_DEV_MEMORY_GB for one run), a scenario run that times its copies: past it the run is stopped and fails MEMORY_LIMIT, naming the process and its memory. Under engine.memoryFloorGB of memory available (default ${defaultMemoryFloorGB}) it fails LOW_MEMORY before starting.`
}

/** The systemd-run flags that place a scope beside the caller's, whichever this systemd takes. */
let scopeFlags: readonly string[] | null | undefined

/**
 * The systemd-run flags that work here, probed once a process: a scope in the caller's own slice
 * (systemd 254+), else in the user manager's default one; null without systemd-run, a reachable
 * user manager or cgroup memory control. The run's environment must reach the user bus
 * (XDG_RUNTIME_DIR or DBUS_SESSION_BUS_ADDRESS), as `unshare -r` cannot: the scope goes outermost.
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

let scopes = 0

/**
 * `command` in a transient systemd scope of its own whose MemoryMax is a quarter above the run's
 * total limit and which may not swap, so a run that outgrows its limit faster than the watchdog
 * looks is killed by the kernel, not left to thrash the machine. The command alone where systemd
 * cannot give one: the watchdog still stands.
 */
export function memoryScope(
  command: readonly string[],
  limit?: Readonly<MemoryLimit>,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const flags = limit ? systemdScope(env) : null
  if (!limit || flags === null) return [...command]
  scopes += 1
  return [
    'systemd-run',
    '--user',
    '--scope',
    '--quiet',
    ...flags,
    `--unit=godot-dev-${process.pid}-${scopes}`,
    '-p',
    `MemoryMax=${Math.round(limit.totalBytes * 1.25)}`,
    '-p',
    'MemorySwapMax=0',
    '--',
    ...command,
  ]
}

/**
 * The MEMORY_LIMIT error of a run `command` that the kernel stopped at its scope's MemoryMax, read
 * from and then cleared off the failed scope; undefined for any other run.
 */
export function scopeVerdict(command: readonly string[]): ToolError | undefined {
  const unit = command.find((arg) => arg.startsWith('--unit=godot-dev-'))?.slice('--unit='.length)
  if (command[0] !== 'systemd-run' || unit === undefined) return undefined
  const scope = `${unit}.scope`
  const result = Bun.spawnSync(['systemctl', '--user', 'show', '-p', 'Result', '--value', scope], {
    stdout: 'pipe',
    stderr: 'ignore',
  })
  Bun.spawnSync(['systemctl', '--user', 'reset-failed', scope], {
    stdout: 'ignore',
    stderr: 'ignore',
  })
  if (result.stdout.toString().trim() !== 'oom-kill') return undefined
  const max = command.find((arg) => arg.startsWith('MemoryMax='))?.slice('MemoryMax='.length)
  return new ToolError(
    'MEMORY_LIMIT',
    `The kernel killed the run at its systemd scope's MemoryMax of ${gigabytes(Number(max))} GB: it outgrew its limit (engine.memoryGB, GODOT_DEV_MEMORY_GB for one run) faster than the watchdog measures.`,
    { scope, memoryMaxGB: gigabytes(Number(max)) },
  )
}

/** Bytes of memory the machine can give a new run without swapping: MemAvailable on Linux. */
function availableBytes(): number {
  if (process.platform === 'linux') {
    try {
      const kb = /^MemAvailable:\s+(\d+)/mu.exec(readFileSync('/proc/meminfo', 'utf8'))?.[1]
      if (kb !== undefined) return Number(kb) * 1024
    } catch {
      /* No /proc: fall back on the runtime's figure. */
    }
  }
  return freemem()
}

/**
 * Fails LOW_MEMORY when the machine has under engine.memoryFloorGB available, before an engine run
 * starts on memory it can only take by swapping.
 */
function assertMemoryRoom(ws: Workspace): void {
  const floorGB = config(ws).engine.memoryFloorGB
  const available = availableBytes()
  if (available >= floorGB * gib) return
  throw new ToolError(
    'LOW_MEMORY',
    `${gigabytes(available)} GB of memory available, under the ${floorGB} GB an engine run needs to start (engine.memoryFloorGB). Wait for other runs to finish, or stop what holds the memory: godot-dev doctor names the machine's Godot slots and their holders.`,
    { availableGB: gigabytes(available), floorGB },
    true,
  )
}

/** What an operation's job needs free before it starts. */
export interface RoomNeeds {
  /** Fails LOW_DISK under disk.floorGB free: the run writes shots and logs. */
  readonly disk?: boolean
  /** Fails LOW_MEMORY under engine.memoryFloorGB available: the run starts Godot. */
  readonly memory?: boolean
}

/** Fails LOW_DISK or LOW_MEMORY when the machine lacks the room an operation needs. */
export function assertRoom(ws: Workspace, needs: Readonly<RoomNeeds>): void {
  if (needs.disk === true) assertDiskRoom(ws)
  if (needs.memory === true) assertMemoryRoom(ws)
}

export interface MemoryReport {
  readonly availableGB: number
  readonly floorGB: number
  readonly processLimitGB: number
  readonly source: string
  readonly scope: string
}

/**
 * Doctor's memory section: the memory available and its floor, the limit of a Godot process and
 * where it came from, and whether systemd backs it with a scope here.
 */
export function memoryReport(
  ws: Workspace,
  env: Readonly<Record<string, string | undefined>>,
): MemoryReport {
  const { gb, source } = memorySetting(ws)
  return {
    availableGB: gigabytes(availableBytes()),
    floorGB: config(ws).engine.memoryFloorGB,
    processLimitGB: gb,
    source,
    scope: gb > 0 && systemdScope(env) !== null ? 'systemd' : 'watchdog only',
  }
}
