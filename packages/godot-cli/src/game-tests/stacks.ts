import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '@benfeather-skills/engine-runtime'

import { workspace } from '../core/context.ts'
import { flakeDir, flakeRef } from '../core/flake.ts'

/** How long gdb has to attach to one process and print its threads' stacks. */
const gdbLimitMs = 60_000
/** The most processes of a group whose stacks are taken: an engine and a wrapper or two. */
const maxProcesses = 4

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/** The fields of /proc/PID/stat after the command name, which may hold spaces and parentheses. */
function statFields(pid: string): string[] {
  const stat = read(`/proc/${pid}/stat`)
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')
}

/** The processes in process group `pgid`, its leader first. */
function groupMembers(pgid: number): number[] {
  let pids: string[] = []
  try {
    pids = readdirSync('/proc').filter((name) => /^\d+$/u.test(name))
  } catch {
    return [pgid]
  }
  // The third field after the name is the process group.
  const members = pids.filter((pid) => statFields(pid)[2] === String(pgid)).map(Number)
  return [pgid, ...members.filter((pid) => pid !== pgid).toSorted((a, b) => a - b)]
}

/** Each thread's name, state and the kernel function it waits in: no ptrace needed. */
function threadTable(pid: number): string {
  let tids: string[] = []
  try {
    tids = readdirSync(`/proc/${pid}/task`).toSorted((a, b) => Number(a) - Number(b))
  } catch {
    return '  (gone)'
  }
  return tids
    .map((tid) => {
      const task = join(`/proc/${pid}/task`, tid)
      const state = statFields(`${pid}/task/${tid}`)[0] ?? '?'
      return `  ${tid} ${read(join(task, 'comm')).trim()} state=${state} wchan=${read(join(task, 'wchan')).trim() || '-'}`
    })
    .join('\n')
}

function executable(pid: number): string {
  try {
    return readlinkSync(`/proc/${pid}/exe`)
  } catch {
    return '?'
  }
}

/** What `thread apply all bt` in gdb prints of one process, less its lines as threads appear. */
async function gdbStacks(
  gdb: readonly string[],
  pid: number,
  env: Readonly<Record<string, string | undefined>>,
) {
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
    { cwd: '/', env, timeoutMs: gdbLimitMs, maxOutput: 400_000 },
  )
  const lines = result.output
    .split('\n')
    .filter(
      (line) => !/^\[New LWP|^warning: (?:Could not load|Unable to find libthread)/u.test(line),
    )
  return `${lines.join('\n').trimEnd()}${result.timedOut ? `\n(gdb timed out after ${gdbLimitMs / 1000} s)` : ''}`
}

/**
 * Gdb from PATH or, failing that, through `nix develop` on `root`'s flake; null when neither has
 * it.
 */
export function gdbCommand(
  env: Readonly<Record<string, string | undefined>>,
  root?: string,
): string[] | null {
  const path = { PATH: env['PATH'] ?? process.env['PATH'] ?? '' }
  const onPath = Bun.which('gdb', path)
  if (onPath !== null) return [onPath]
  if (root === undefined || root === '') return null
  const flake = flakeDir(workspace(root))
  if (!existsSync(join(flake, 'flake.nix'))) return null
  const nix = Bun.which('nix', path)
  return nix === null ? null : [nix, 'develop', flakeRef(flake), '--command', 'gdb']
}

/** One process's section: its command line, its threads from /proc and, with gdb, their stacks. */
async function processStacks(
  pid: number,
  gdb: readonly string[] | null,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string[]> {
  const cmdline = read(`/proc/${pid}/cmdline`).split('\0').join(' ').trim()
  const threads = `--- process ${pid}: ${cmdline === '' ? executable(pid) : cmdline}\nThreads:\n${threadTable(pid)}`
  if (gdb === null)
    return [threads, '(no gdb on PATH and no flake to take it from, so no stacks of its threads)']
  try {
    return [threads, await gdbStacks(gdb, pid, env)]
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
 */
export async function captureStacks(
  pgid: number,
  env: Readonly<Record<string, string | undefined>> = process.env,
  root?: string,
): Promise<string> {
  if (process.platform !== 'linux')
    return `(stacks are taken on Linux only, not ${process.platform})`
  const gdb = gdbCommand(env, root)
  const sections: string[] = []
  for (const pid of groupMembers(pgid).slice(0, maxProcesses))
    sections.push(...(await processStacks(pid, gdb, env)))
  return sections.join('\n\n')
}
