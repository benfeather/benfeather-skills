import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { basename, join } from 'node:path'

import { run } from '@benfeather-skills/engine-runtime'

import { workspace } from '../core/context.ts'
import { flakeDir, flakeRef } from '../core/flake.ts'

/** The most processes of a group whose stacks are taken: an engine and a wrapper or two. */
const maxProcesses = 4

/** Where captureStacks looks, and what it runs gdb with. */
export interface StackSources {
  /** The environment gdb runs in, whose PATH it is found on. */
  readonly env: Readonly<Record<string, string | undefined>>
  /** The checkout whose dev shell has gdb when PATH lacks it. */
  readonly root: string
  /** The proc file system the processes are read from. */
  readonly proc?: string
  /** How long gdb has to attach to one process and print its threads' stacks. */
  readonly gdbLimitMs?: number
}

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/**
 * The fields of a stat file after the command name, which may hold spaces and parentheses.
 *
 * @param path - The stat file.
 * @returns Its fields, none when it is gone.
 */
function statFields(path: string): string[] {
  const stat = read(path)
  return stat === '' ? [] : stat.slice(stat.lastIndexOf(')') + 2).split(' ')
}

/**
 * The processes in process group `pgid`, its leader first.
 *
 * @param proc - The proc file system.
 * @param pgid - The group.
 * @returns The pids.
 */
function groupMembers(proc: string, pgid: number): number[] {
  let pids: string[] = []
  try {
    pids = readdirSync(proc).filter((name) => /^\d+$/u.test(name))
  } catch {
    return [pgid]
  }
  // The third field after the name is the process group.
  const members = pids
    .filter((pid) => statFields(join(proc, pid, 'stat'))[2] === String(pgid))
    .map(Number)
  return [pgid, ...members.filter((pid) => pid !== pgid).toSorted((a, b) => a - b)]
}

/**
 * Each thread's name, state and the kernel function it waits in: no ptrace needed.
 *
 * @param folder - The process's folder in the proc file system.
 * @returns A line for each thread, or a note that the process is gone.
 */
function threadTable(folder: string): string {
  let tids: string[] = []
  try {
    tids = readdirSync(join(folder, 'task')).toSorted((a, b) => Number(a) - Number(b))
  } catch {
    return '  (gone)'
  }
  return tids
    .map((tid) => {
      const task = join(folder, 'task', tid)
      const state = statFields(join(task, 'stat'))[0] ?? '?'
      return `  ${tid} ${read(join(task, 'comm')).trim()} state=${state} wchan=${read(join(task, 'wchan')).trim() || '-'}`
    })
    .join('\n')
}

function executable(folder: string): string {
  try {
    return readlinkSync(join(folder, 'exe'))
  } catch {
    return '?'
  }
}

/**
 * What `thread apply all bt` in gdb prints of one process, less its lines as threads appear.
 *
 * @param gdb - The command that runs gdb.
 * @param pid - The process.
 * @param sources - The environment gdb runs in, and how long it has.
 * @returns The stacks, and a note when gdb ran out of time.
 */
async function gdbStacks(
  gdb: readonly string[],
  pid: number,
  sources: StackSources,
): Promise<string> {
  const limitMs = sources.gdbLimitMs ?? 60_000
  const result = await run(
    [
      ...gdb,
      '-batch',
      '-nx',
      '-p',
      String(pid),
      '-ex',
      'set pagination off',
      '-ex',
      'set print thread-events off',
      '-ex',
      'thread apply all bt',
    ],
    { cwd: '/', env: sources.env, timeoutMs: limitMs, maxOutput: 400_000 },
  )
  const lines = result.output
    .split('\n')
    .filter(
      (line) => !/^\[New LWP|^warning: (?:Could not load|Unable to find libthread)/u.test(line),
    )
  return `${lines.join('\n').trimEnd()}${result.timedOut ? `\n(gdb timed out after ${limitMs / 1000} s)` : ''}`
}

/**
 * Gdb from PATH or, failing that, through `nix develop` on `root`'s flake; null when neither has
 * it.
 *
 * @param env - The environment whose PATH gdb and nix are found on.
 * @param root - The checkout whose flake has gdb, if any.
 * @returns The command that runs gdb, or null.
 */
export function gdbCommand(
  env: Readonly<Record<string, string | undefined>>,
  root?: string,
): string[] | null {
  const path = { PATH: env['PATH'] ?? '' }
  const onPath = Bun.which('gdb', path)
  if (onPath !== null) return [onPath]
  if (root === undefined || root === '') return null
  const flake = flakeDir(workspace(root))
  if (!existsSync(join(flake, 'flake.nix'))) return null
  const nix = Bun.which('nix', path)
  return nix === null ? null : [nix, 'develop', flakeRef(flake), '--command', 'gdb']
}

/**
 * One process's section: its command line, its threads from /proc and, with gdb, their stacks.
 *
 * @param folder - The process's folder in the proc file system, named for its pid.
 * @param gdb - The command that runs gdb, or null.
 * @param sources - What gdb runs with.
 * @returns The section's parts.
 */
async function processStacks(
  folder: string,
  gdb: readonly string[] | null,
  sources: StackSources,
): Promise<string[]> {
  const pid = Number(basename(folder))
  const cmdline = read(join(folder, 'cmdline')).split('\0').join(' ').trim()
  const threads = `--- process ${pid}: ${cmdline === '' ? executable(folder) : cmdline}\nThreads:\n${threadTable(folder)}`
  if (gdb === null)
    return [threads, '(no gdb on PATH and no flake to take it from, so no stacks of its threads)']
  try {
    return [threads, await gdbStacks(gdb, pid, sources)]
  } catch (error) {
    return [threads, `(gdb failed: ${String(error)})`]
  }
}

/**
 * Describes where a hung process group is, before it is killed: each process's threads from /proc
 * and, with gdb, every thread's stack. A process in a user namespace the caller made (an isolated
 * engine run) is attachable under Yama's ptrace_scope 1, since the caller holds CAP_SYS_PTRACE
 * there. gdb comes from PATH or, for a session whose shell predates the flake's gdb, from the dev
 * shell of the checkout at `root`, from its nix/flake.nix. Never throws: what it can't learn it
 * says.
 *
 * @param pgid - The hung process group.
 * @param sources - Where the processes are read from, and what gdb runs with.
 * @returns The group's stacks, as text.
 */
export async function captureStacks(pgid: number, sources: StackSources): Promise<string> {
  if (process.platform !== 'linux')
    return `(stacks are taken on Linux only, not ${process.platform})`
  const gdb = gdbCommand(sources.env, sources.root)
  const proc = sources.proc ?? '/proc'
  const pids = groupMembers(proc, pgid).slice(0, maxProcesses)
  const sections = await Promise.all(
    pids.map((pid) => processStacks(join(proc, String(pid)), gdb, sources)),
  )
  return sections.flat().join('\n\n')
}
