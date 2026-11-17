// Free disk space: doctor's warning under disk.warnGB, naming what uses the space, and the floor
// under which runs that write logs, shots and videos refuse to start.

import { existsSync, lstatSync, readdirSync, statfsSync } from 'node:fs'
import { join } from 'node:path'

import { config } from './config.ts'
import { git, ToolError, type Workspace } from './context.ts'

const gib = 2 ** 30

/** Gigabytes, to one decimal place. */
export const inGB = (bytes: number): number => Math.round((bytes / gib) * 10) / 10

/** Bytes free to this user on the disk holding `path`. */
function freeBytes(path: string): number {
  const stats = statfsSync(path)
  return stats.bavail * stats.bsize
}

/** The apparent size of every file under `path`, symlinks not followed; 0 when it is missing. */
export function treeBytes(path: string): number {
  if (!existsSync(path)) return 0
  const stats = lstatSync(path)
  if (!stats.isDirectory()) return stats.size
  let total = 0
  for (const name of readdirSync(path)) total += treeBytes(join(path, name))
  return total
}

/** The main checkout's job store, evidence copies and other worktrees, with their sizes. */
function usage(ws: Workspace) {
  const listed = git(ws.mainRoot, ['worktree', 'list', '--porcelain'])
  const worktrees = listed
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
    .filter((path) => path !== ws.mainRoot)
  const measured = (path: string) => {
    const bytes = treeBytes(path)
    return { path, bytes, gb: inGB(bytes) }
  }
  const sizes = worktrees.map((path) => treeBytes(path))
  const worktreeBytes = sizes.reduce((sum, bytes) => sum + bytes, 0)
  return {
    jobs: measured(join(ws.mainRoot, '.tmp/godot-dev/jobs')),
    evidence: measured(join(ws.mainRoot, '.tmp/evidence')),
    worktrees: { count: worktrees.length, bytes: worktreeBytes, gb: inGB(worktreeBytes) },
  }
}

export interface DiskReport {
  readonly freeGB: number
  readonly warnGB: number
  readonly floorGB: number
  readonly low: boolean
  readonly warning?: string
  readonly usage?: ReturnType<typeof usage>
}

/**
 * Doctor's disk section: the space free and the thresholds; under disk.warnGB, a warning and what
 * uses the space (measured only then, as walking an 11 GB store takes seconds).
 */
export function diskReport(ws: Workspace): DiskReport {
  const { warnGB, floorGB } = config(ws).disk
  const free = freeBytes(ws.root)
  const low = free < warnGB * gib
  const report = { freeGB: inGB(free), warnGB, floorGB, low }
  if (!low) return report
  return {
    ...report,
    warning: `${inGB(free)} GB free, under ${warnGB} GB; under ${floorGB} GB scenario runs, tests and verify refuse to start. Free space: godot-dev job prune (--dry-run lists first) clears old jobs and evidence copies; godot-dev worktree remove clears a landed branch's worktree.`,
    usage: usage(ws),
  }
}

/** Fails LOW_DISK when the disk has under disk.floorGB free, before a run writes half its output. */
export function assertDiskRoom(ws: Workspace): void {
  const { floorGB } = config(ws).disk
  const free = freeBytes(ws.root)
  if (free >= floorGB * 2 ** 30) return
  throw new ToolError(
    'LOW_DISK',
    `${inGB(free)} GB free on the disk holding ${ws.root}, under the ${floorGB} GB a run needs (disk.floorGB). Free space first: godot-dev job prune (--dry-run lists first) clears old jobs and evidence copies; godot-dev doctor names what uses the space.`,
    { freeGB: inGB(free), floorGB },
  )
}
