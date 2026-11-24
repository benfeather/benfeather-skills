// A call's spill: the files an mcp call wrote beyond the paths its arguments name. Saving one
// scene, Godot's editor also saves each external resource it holds as edited, and a newer editor
// resaves files in its own format (4.6+ writes unique_id and drops load_steps), so a save can
// rewrite resources it never touched (benfeather/dotfiles#258). godot-dev can't stop that reliably,
// so mcp call names each such file in its answer rather than leave an agent to find it with git.
import { statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { git, ToolError, type Workspace } from 'dev-runtime'

import type { Call } from '../workers/mcp.ts'

/** Files Godot writes beside a target: a script's or shader's uid, an asset's import settings. */
const sidecars = ['.uid', '.import']

/** Each changed or untracked file, by its path from the root, with its modification time and size. */
function snapshot(root: string): ReadonlyMap<string, string> {
  const listed = git(root, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--no-renames',
  ])
  // Each entry is two status letters, a space and the path.
  const paths = listed.split('\0').flatMap((entry) => (entry.length > 3 ? [entry.slice(3)] : []))
  return new Map(paths.map((path) => [path, stamp(join(root, path))]))
}

/** A file's modification time and size, or `gone` for a deleted file. */
function stamp(file: string): string {
  const stat = statSync(file, { throwIfNoEntry: false })
  return stat === undefined ? 'gone' : `${String(stat.mtimeMs)}:${String(stat.size)}`
}

/** Every res:// path in an argument, however deeply nested, as a path from the project's root. */
function namedPaths(value: unknown): string[] {
  if (typeof value === 'string')
    return value.startsWith('res://') ? [value.slice('res://'.length).replace(/\/$/u, '')] : []
  if (typeof value !== 'object' || value === null) return []
  return Object.values(value).flatMap((item) => namedPaths(item))
}

/** Whether a path is a target, a target's sidecar, or under a target folder. */
function targeted(path: string, targets: readonly string[]): boolean {
  return targets.some(
    (target) =>
      path === target ||
      path.startsWith(`${target}/`) ||
      sidecars.some((sidecar) => path === `${target}${sidecar}`),
  )
}

/** A spill and its note when it isn't empty. */
export interface Spill {
  readonly spill: readonly string[]
  readonly spillNote?: string
}

/** The files changed since `before` that no call names, as res:// paths. */
function spillSince(
  ws: Workspace,
  calls: readonly Call[],
  before: ReadonlyMap<string, string>,
): Spill {
  const targets = [
    relative(ws.root, ws.state),
    ...calls.flatMap((call) => namedPaths(call.arguments)),
  ]
  const after = snapshot(ws.root)
  // A file changed before the calls that they restored to its committed state leaves the listing.
  const spill = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path) && !targeted(path, targets))
    .map((path) => `res://${path}`)
    .toSorted()
  if (spill.length === 0) return { spill }
  return {
    spill,
    spillNote:
      'The editor wrote these files beyond the paths the calls name (a scene save also saves each resource the editor holds as edited, in its own format): check each with git diff and restore those the change does not need.',
  }
}

/**
 * Runs the calls and reports their spill: each file changed while they ran that no call names, as
 * git status and file times tell it, a file restored to its committed state among them. Only the
 * changed files are read, never the whole tree, so a large project stays cheap.
 *
 * @param ws - The checkout the calls reach; without its own Git repository there's no spill to
 *   tell.
 * @param calls - The calls `run` makes, whose res:// arguments are their targets.
 * @param run - Makes the calls and answers their results.
 * @returns The results with the spill; a ToolError `run` throws carries a spill in its details too.
 */
export async function withSpill<T>(
  ws: Workspace,
  calls: readonly Call[],
  run: () => Promise<T>,
): Promise<{ readonly results: T } & Partial<Spill>> {
  if (!ws.hasGit) return { results: await run() }
  const before = snapshot(ws.root)
  try {
    return { results: await run(), ...spillSince(ws, calls, before) }
  } catch (error) {
    const spilled = spillSince(ws, calls, before)
    if (!(error instanceof ToolError) || spilled.spill.length === 0) throw error
    const details = typeof error.details === 'object' ? error.details : { details: error.details }
    throw new ToolError(
      error.code,
      error.message,
      { ...details, ...spilled },
      {
        cause: error.cause,
        retryable: error.retryable,
      },
    )
  }
}
