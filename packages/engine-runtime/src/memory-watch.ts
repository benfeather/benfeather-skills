// The memory watchdog: measures what a run's processes hold resident and stops a run past its limit,
// or past its claim while the machine is under its memory floor: claims admit runs against the
// machine's memory, so a run that outgrows its claim may exhaust it with every run inside its limit.
// Resident memory is what is measured, never address space: Godot and Vulkan map far more than they
// touch, so an address-space limit (ulimit -v) would fail a healthy engine.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'

import { z } from 'zod'

import { holdsGpu } from './gpu-use.ts'
import { availableBytes, gib, gigabytes, type MemoryLimit } from './memory.ts'
import { ToolError } from './tool-error.ts'

/** One process of a run, with what it holds resident. */
export interface ProcessMemory {
  readonly pid: number
  readonly pgid: number
  readonly rssBytes: number
  readonly command: readonly string[]
}

interface ProcessEntry {
  readonly pid: number
  readonly ppid: number
  readonly pgid: number
}

/**
 * Every process on Linux, from `proc`/<pid>/stat: its parent and process group.
 * @param proc - The proc filesystem.
 * @returns The processes.
 */
function linuxProcesses(proc: string): ProcessEntry[] {
  const entries: ProcessEntry[] = []
  for (const name of readdirSync(proc)) {
    const pid = Number(name)
    if (!Number.isInteger(pid)) continue
    try {
      const stat = readFileSync(`${proc}/${name}/stat`, 'utf8')
      // The command name, in parentheses, may itself hold spaces and parentheses.
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      entries.push({ pid, ppid: Number(fields[1]), pgid: Number(fields[2]) })
    } catch {
      /* It exited while the folder was read. */
    }
  }
  return entries
}

/**
 * A Linux process's resident memory (VmRSS) and command line; undefined once it has exited.
 * @param entry - The process.
 * @param proc - The proc filesystem.
 * @returns Its memory and command, or undefined.
 */
function linuxMemory(entry: Readonly<ProcessEntry>, proc: string): ProcessMemory | undefined {
  try {
    const status = readFileSync(`${proc}/${entry.pid}/status`, 'utf8')
    const kb = Number(/^VmRSS:\s+(\d+)/mu.exec(status)?.[1] ?? 0)
    const command = readFileSync(`${proc}/${entry.pid}/cmdline`, 'utf8').split('\0').slice(0, -1)
    return { ...entry, rssBytes: kb * 1024, command }
  } catch {
    return undefined
  }
}

/**
 * Every process elsewhere, from ps: its parent, group, resident memory and command.
 * @returns The processes.
 */
function psProcesses(): (ProcessEntry & ProcessMemory)[] {
  const ps = Bun.spawnSync(['ps', '-A', '-o', 'pid=,ppid=,pgid=,rss=,command='], {
    stdout: 'pipe',
    stderr: 'ignore',
  })
  return ps.stdout
    .toString()
    .split('\n')
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u.exec(line)
      if (!match) return []
      const command = String(match[5]).split(' ')
      return [
        {
          pid: Number(match[1]),
          ppid: Number(match[2]),
          pgid: Number(match[3]),
          rssBytes: Number(match[4]) * 1024,
          command,
        },
      ]
    })
}

/**
 * The entries in `leader`'s process group or descended from `leader`.
 * @param entries - Every process.
 * @param leader - The run's leader.
 * @returns The run's processes.
 */
function runMembers<T extends ProcessEntry>(entries: readonly T[], leader: number): T[] {
  const children = new Map<number, T[]>()
  for (const entry of entries)
    children.set(entry.ppid, [...(children.get(entry.ppid) ?? []), entry])
  const members = new Map<number, T>()
  const queue = entries.filter((entry) => entry.pid === leader || entry.pgid === leader)
  for (let entry = queue.pop(); entry !== undefined; entry = queue.pop()) {
    if (members.has(entry.pid)) continue
    members.set(entry.pid, entry)
    queue.push(...(children.get(entry.pid) ?? []))
  }
  return [...members.values()]
}

/**
 * Every how many measures a run's processes are looked for on Linux. That reads every process on the
 * machine, which at each measure took a third of a core for each run.
 */
const membersEvery = 4

/**
 * Measures the run whose leader is `leader`: its process group and every descendant, as a
 * scenario's copies lead groups of their own, each with its resident memory: on Linux from the
 * process folder `proc` (/proc), where a process the run starts counts from the next of every
 * fourth measure; elsewhere, or with no such folder, from ps.
 * @param leader - The run's leader.
 * @param proc - The proc filesystem.
 * @returns What takes one measure: the run's processes and their memory.
 */
export function runMeasurer(leader: number, proc = '/proc'): () => ProcessMemory[] {
  if (process.platform !== 'linux' || !existsSync(proc))
    return () => runMembers(psProcesses(), leader)
  let members: readonly ProcessEntry[] = []
  let measures = 0
  return () => {
    if (measures % membersEvery === 0) members = runMembers(linuxProcesses(proc), leader)
    measures += 1
    return members.flatMap((entry) => linuxMemory(entry, proc) ?? [])
  }
}

/**
 * One measure of the run whose leader is `leader` (runMeasurer).
 * @param leader - The run's leader.
 * @param proc - The proc filesystem.
 * @returns The run's processes and their memory.
 */
export function runMemory(leader: number, proc?: string): ProcessMemory[] {
  return runMeasurer(leader, proc)()
}

/**
 * A program's name, and the log file a Godot copy writes, which names its role.
 * @param entry - The process.
 * @returns Its description.
 */
function describe(entry: Readonly<ProcessMemory>): string {
  const program = basename(entry.command[0] ?? '?')
  const flag = entry.command.indexOf('--log-file')
  const log = flag < 0 ? undefined : entry.command[flag + 1]
  return `${program} (pid ${entry.pid}${log === undefined ? '' : `, ${basename(log)}`})`
}

/**
 * The error of a run whose processes hold too much, or undefined: MEMORY_LIMIT past `limit`;
 * LOW_MEMORY, retryable, past its claim while the machine has under the limit's floor `available`
 * (read only then). A run at or under its claim is never stopped for the machine's state.
 * @param processes - The run's processes.
 * @param limit - The run's limit and claim.
 * @param available - Reads the bytes the machine has available.
 * @returns The error, or undefined.
 */
export function memoryVerdict(
  processes: readonly ProcessMemory[],
  limit: Readonly<MemoryLimit>,
  available: () => number = availableBytes,
): ToolError | undefined {
  const biggest = processes.toSorted((a, b) => b.rssBytes - a.rssBytes)[0]
  if (biggest === undefined) return undefined
  const total = processes.reduce((sum, entry) => sum + entry.rssBytes, 0)
  return (
    limitVerdict(biggest, total, processes.length, limit) ??
    pressureVerdict(biggest, total, limit, available)
  )
}

/**
 * The MEMORY_LIMIT error of a run past its limit, a process's or its processes' `total`.
 * @param biggest - The run's biggest process.
 * @param total - What its processes hold.
 * @param count - How many there are.
 * @param limit - The run's limit.
 * @returns MEMORY_LIMIT, or undefined within the limit.
 */
function limitVerdict(
  biggest: Readonly<ProcessMemory>,
  total: number,
  count: number,
  limit: Readonly<MemoryLimit>,
): ToolError | undefined {
  const overProcess = biggest.rssBytes > limit.processBytes
  if (!overProcess && total <= limit.totalBytes) return undefined
  const what = overProcess
    ? `over its limit of ${gigabytes(limit.processBytes)} GB a process`
    : `while the run's ${count} processes held ${gigabytes(total)} GB, over their limit of ${gigabytes(limit.totalBytes)} GB together`
  return new ToolError(
    'MEMORY_LIMIT',
    `Stopped the run: ${describe(biggest)} held ${gigabytes(biggest.rssBytes)} GB resident, ${what} (${limit.setting}). A run that needs more raises the limit; one that grew without end leaks.`,
    {
      pid: biggest.pid,
      command: biggest.command.slice(0, 6),
      rssGB: gigabytes(biggest.rssBytes),
      processLimitGB: gigabytes(limit.processBytes),
      totalGB: gigabytes(total),
      totalLimitGB: gigabytes(limit.totalBytes),
    },
  )
}

/**
 * The LOW_MEMORY error of a run whose processes hold `total`, over its claim, while the machine has
 * under the limit's floor available: the run's claim let other runs start, so it is the one to
 * stop.
 * @param biggest - The run's biggest process.
 * @param total - What its processes hold.
 * @param limit - The run's limit, claim and floor.
 * @param available - Reads the bytes the machine has available.
 * @returns LOW_MEMORY, or undefined.
 */
function pressureVerdict(
  biggest: Readonly<ProcessMemory>,
  total: number,
  limit: Readonly<MemoryLimit>,
  available: () => number,
): ToolError | undefined {
  const { floor } = limit
  if (floor === undefined || total <= limit.claimBytes) return undefined
  const free = available()
  if (free >= floor.floorGB * gib) return undefined
  return new ToolError(
    'LOW_MEMORY',
    `Stopped the run: its processes held ${gigabytes(total)} GB resident, over the ${gigabytes(limit.claimBytes)} GB it claimed of the machine's engine memory, while the machine had ${gigabytes(free)} GB available, under its floor of ${floor.floorGB} GB (${floor.setting}). Run it again once other runs finish: ${floor.advice}`,
    {
      pid: biggest.pid,
      command: biggest.command.slice(0, 6),
      rssGB: gigabytes(biggest.rssBytes),
      totalGB: gigabytes(total),
      claimGB: gigabytes(limit.claimBytes),
      availableGB: gigabytes(free),
      floorGB: floor.floorGB,
    },
    { retryable: true },
  )
}

/**
 * A running watchdog: its verdict once the run went past its limit, the most the run held at one
 * measure and the most one of its processes did, whether it was seen drawing on the GPU (when asked
 * to look), and its stop.
 */
export interface MemoryWatch {
  readonly error: () => ToolError | undefined
  readonly peakBytes: () => number
  readonly peakProcessBytes: () => number
  /** The most each process held at one measure, with its command line, by process. */
  readonly processPeaks: () => readonly ProcessPeak[]
  readonly gpuSeen: () => boolean
  readonly stop: () => void
}

/** The most one process of a run held resident at one measure, and its command line. */
export type ProcessPeak = Readonly<{ command: readonly string[]; peakBytes: number }>

/** How often the watchdog measures a run. */
const memoryPollMs = 250
/** Every how many measures it looks for GPU devices, which reads every process's open files. */
const gpuEvery = 4

/** The process a memory verdict's details name: the biggest, which it kills. */
const verdictPid = z.object({ pid: z.number() })

/**
 * Kills the process a verdict names at once.
 * @param error - The verdict, whose details name the process.
 */
function killBiggest(error: Readonly<ToolError>): void {
  try {
    process.kill(verdictPid.parse(error.details).pid, 'SIGKILL')
  } catch {
    /* Already gone. */
  }
}

/**
 * Measures the run led by `leader` every 250 ms (a process it starts counts within a second) and,
 * the first time it holds more than `limit`, or more than its claim while the machine is under the
 * limit's floor (memoryVerdict), kills its
 * biggest process at once, as each moment it grows on costs the machine, and gives the run's
 * processes to `exceeded` to stop the rest. It reads the machine's available memory from
 * `options.available` (availableBytes unless given); with `options.lookForGpu`, it also notes
 * whether the run holds a GPU device open, once a second.
 * @param leader - The run's leader.
 * @param limit - The run's limit and claim.
 * @param exceeded - Told the run's processes once it is stopped.
 * @param options - Whether to look for the GPU, and how to read the memory available.
 * @returns The watch: its error, peaks and stop.
 */
export function watchMemory(
  leader: number,
  limit: Readonly<MemoryLimit>,
  exceeded: (processes: readonly ProcessMemory[]) => void,
  options: Readonly<{ lookForGpu?: boolean; available?: (() => number) | undefined }> = {},
): MemoryWatch {
  const { lookForGpu = false, available = availableBytes } = options
  let error: ToolError | undefined
  let peak = 0
  let peakProcess = 0
  const peaks = new Map<number, ProcessPeak>()
  let gpu = false
  let ticks = 0
  const measure = runMeasurer(leader)
  const timer = setInterval(() => {
    const processes = measure()
    peak = Math.max(
      peak,
      processes.reduce((total, entry) => total + entry.rssBytes, 0),
    )
    for (const { pid, command, rssBytes } of processes) {
      peakProcess = Math.max(peakProcess, rssBytes)
      if (rssBytes > (peaks.get(pid)?.peakBytes ?? -1))
        peaks.set(pid, { command, peakBytes: rssBytes })
    }
    ticks += 1
    if (lookForGpu && !gpu && ticks % gpuEvery === 1) gpu = holdsGpu(processes.map((p) => p.pid))
    error = memoryVerdict(processes, limit, available)
    if (!error) return
    clearInterval(timer)
    killBiggest(error)
    exceeded(processes)
  }, memoryPollMs)
  return {
    error: () => error,
    peakBytes: () => peak,
    peakProcessBytes: () => peakProcess,
    processPeaks: () => [...peaks.values()],
    gpuSeen: () => gpu,
    stop: () => {
      clearInterval(timer)
    },
  }
}
