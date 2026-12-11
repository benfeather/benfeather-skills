// Free disk space: doctor's warning under disk.warnGB, naming what uses the space, the floor under
// which runs that write logs, shots and videos refuse to start, and worktrees emptied of files.

import { existsSync, lstatSync, readdirSync, statfsSync } from 'node:fs'
import { join } from 'node:path'

import { git, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { config } from './config.ts'
import { checkoutPaths } from './context.ts'
import { present } from './narrow.ts'

const gib = 2 ** 30

/**
 * Gigabytes, to one decimal place.
 * @param bytes - The bytes.
 * @returns The number.
 */
export const inGB = (bytes: number): number => Math.round((bytes / gib) * 10) / 10

/**
 * Bytes free to this user on the disk holding `path`.
 * @param path - The path.
 * @returns The number.
 */
function freeBytes(path: string): number {
  const stats = statfsSync(path)
  return stats.bavail * stats.bsize
}

/**
 * The apparent size of every file under `path`, symlinks not followed; 0 when it is missing.
 * @param path - The path.
 * @returns The apparent size of every file under `path`, symlinks not followed.
 */
export function treeBytes(path: string): number {
  if (!existsSync(path)) return 0
  const stats = lstatSync(path)
  if (!stats.isDirectory()) return stats.size
  let total = 0
  for (const name of readdirSync(path)) total += treeBytes(join(path, name))
  return total
}

/**
 * The main checkout's job store, evidence copies and other worktrees, with their sizes.
 * @param ws - The checkout.
 * @returns The main checkout's job store, evidence copies and other worktrees, with their sizes.
 */
function usage(ws: Workspace) {
  const worktrees = checkoutPaths(ws.mainRoot).filter((path) => path !== ws.mainRoot)
  const measured = (path: string) => {
    const bytes = treeBytes(path)
    return { path, bytes, gb: inGB(bytes) }
  }
  const sizes = worktrees.map((path) => treeBytes(path))
  const worktreeBytes = sizes.reduce((sum, bytes) => sum + bytes, 0)
  return {
    jobs: measured(join(ws.mainRoot, '.tmp/godot-cli/jobs')),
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
 * @param ws - The checkout.
 * @returns Doctor's disk section.
 */
export function diskReport(ws: Workspace): DiskReport {
  const { warnGB, floorGB } = config(ws).disk
  const free = freeBytes(ws.root)
  const low = free < warnGB * gib
  const report = { freeGB: inGB(free), warnGB, floorGB, low }
  if (!low) return report
  return {
    ...report,
    warning: `${inGB(free)} GB free, under ${warnGB} GB; under ${floorGB} GB scenario runs, tests and verify refuse to start. Free space: godot-cli job prune (--dry-run lists first) clears old jobs and evidence copies; godot-cli worktree remove clears a landed branch's worktree.`,
    usage: usage(ws),
  }
}

/**
 * Fails LOW_DISK when the disk has under disk.floorGB free, before a run writes half its output.
 * @param ws - The checkout.
 */
export function assertDiskRoom(ws: Workspace): void {
  const { floorGB } = config(ws).disk
  const free = freeBytes(ws.root)
  if (free >= floorGB * 2 ** 30) return
  throw new ToolError(
    'LOW_DISK',
    `${inGB(free)} GB free on the disk holding ${ws.root}, under the ${floorGB} GB a run needs (disk.floorGB). Free space first: godot-cli job prune (--dry-run lists first) clears old jobs and evidence copies; godot-cli doctor names what uses the space.`,
    { freeGB: inGB(free), floorGB },
  )
}

/**
 * Registered worktrees whose folder is empty, as a host's cleanup can leave them: `git worktree
 * remove` fails on one, having no `.git` to validate. One `git worktree add` is still filling is
 * left out.
 * @param ws - The checkout.
 * @returns The texts.
 */
export function emptyWorktrees(ws: Workspace): string[] {
  if (ws.gitRoot === null) return []
  return git(ws.root, ['worktree', 'list', '--porcelain'])
    .split('\n\n')
    .flatMap((entry) => {
      const path = present(entry.split('\n')[0], 'a worktree line').replace(/^worktree /u, '')
      const empty = existsSync(path) && readdirSync(path).length === 0
      return empty && !entry.includes('\nlocked initializing') ? [path] : []
    })
}
