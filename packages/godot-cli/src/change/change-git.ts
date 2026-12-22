// Git's listings a change set is made of: raw diffs, untracked files, commits and a merge's heads.

import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
  cleanEnv,
  privatePath,
  ToolError,
  type Workspace,
  ownEnv,
} from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { sourceOf } from '../game-tests/reference-graph.ts'
import { entryOf, type EntryKind, type PathChange } from './path-change.ts'

/** Git's empty tree: the before side of a checkout with no commit yet. */
export const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/** One git run: whether it succeeded, its exit code, and its untrimmed output. */
export type GitRun = {
  readonly ok: boolean
  /** Git's exit code; none when a signal ended it. */
  readonly code: number | null
  readonly out: string
  readonly err: string
}

/**
 * Git's raw run of `args` in the checkout. With `index`, git reads the index it was given in
 * GIT_INDEX_FILE (a hook's, or a partial commit's) rather than the checkout's own.
 * @param ws - The checkout.
 * @param args - The arguments.
 * @param index - Whether it reads the index git was given.
 * @returns Git's raw run of `args` in the checkout.
 */
export function gitRun(ws: Workspace, args: readonly string[], index = false): GitRun {
  const file = index && ws.ownIndex !== true ? ownEnv()['GIT_INDEX_FILE'] : undefined
  const proc = Bun.spawnSync(['git', ...args], {
    cwd: ws.root,
    env: { ...cleanEnv(), ...(file === undefined ? {} : { GIT_INDEX_FILE: file }) },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return {
    ok: proc.exitCode === 0,
    code: proc.exitCode,
    out: proc.stdout.toString(),
    err: proc.stderr.toString().trim(),
  }
}

/**
 * Git's output for `args`.
 *
 * @param ws - The checkout.
 * @param args - The arguments.
 * @param index - Whether it reads the index git was given.
 * @returns Git's output for `args`.
 * @throws ToolError GIT_FAILED naming the command, git's complaint and the fix.
 */
export function gitOut(ws: Workspace, args: readonly string[], index = false): string {
  const run = gitRun(ws, args, index)
  if (!run.ok) throw gitFailed(ws, args, run)
  return run.out
}

/**
 * The GIT_FAILED error for a failed run of `args`: the command, git's complaint and the fix.
 * @param ws - The checkout.
 * @param args - The arguments.
 * @param run - The run.
 * @returns The GIT_FAILED error for a failed run of `args`.
 */
export const gitFailed = (ws: Workspace, args: readonly string[], run: GitRun): ToolError =>
  new ToolError(
    'GIT_FAILED',
    `git ${args.join(' ')} failed in ${ws.root}, so its change can't be listed: ${run.err || 'git gave no message'}; fix what git reports (git status shows the checkout's state) and run again.`,
    { args },
  )

/**
 * Whether git tracks the workspace's folder: its repository's root, or a folder in a repository
 * that doesn't ignore it. A change set lists paths from that folder, and nothing outside it.
 * @param ws - The checkout.
 * @returns Whether git tracks the workspace's folder.
 */
export function inRepository(ws: Workspace): boolean {
  return ws.gitRoot !== null
}

/**
 * Refuses a folder git doesn't track: it has no change to list.
 *
 * @param ws - The checkout.
 * @throws ToolError NOT_A_CHECKOUT naming the fix.
 */
export function requireCheckout(ws: Workspace): void {
  if (!inRepository(ws))
    throw new ToolError(
      'NOT_A_CHECKOUT',
      `${ws.root} is in no git checkout, or in one that ignores it, so it has no change to list; run in a git checkout, or name the files to work on.`,
    )
}

/**
 * The commit HEAD names, or null before the first commit.
 * @param ws - The checkout.
 * @returns The commit HEAD names, or null before the first commit.
 */
export function headOf(ws: Workspace): string | null {
  const run = gitRun(ws, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  return run.ok ? run.out.trim() : null
}

/**
 * The commit `ref` names.
 *
 * @param ws - The checkout.
 * @param ref - The git reference.
 * @returns The commit `ref` names.
 * @throws ToolError INVALID_ARGUMENT when it names none.
 */
export function commitOf(ws: Workspace, ref: string): string {
  const run = gitRun(ws, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  if (!run.ok)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `${ref} names no commit in ${ws.root}, so there is no change to list from it; give a branch, tag or commit that git log shows.`,
      { ref },
    )
  return run.out.trim()
}

/** A variable git sets in a merge's hooks for each head it brings in, named for the commit. */
const mergeHeadVariable = /^GITHEAD_([\da-f]{40}|[\da-f]{64})$/u

/**
 * The heads a merge being committed brings in: MERGE_HEAD's, or under the pre-merge-commit hook,
 * which git runs before it writes MERGE_HEAD, those its GITHEAD_<commit> variables name. None
 * outside a merge.
 * @param ws - The checkout.
 * @returns The heads a merge being committed brings in.
 */
export function mergeHeads(ws: Workspace): string[] {
  const file = resolve(ws.root, gitOut(ws, ['rev-parse', '--git-path', 'MERGE_HEAD']).trim())
  if (existsSync(file)) return readFileSync(file, 'utf8').split('\n').filter(Boolean)
  return Object.keys(ownEnv()).flatMap((name) => mergeHeadVariable.exec(name)?.[1] ?? [])
}

/**
 * The entry a git mode names; none for the zero mode of a missing side.
 * @param mode - The mode.
 * @returns The entry a git mode names.
 */
export function kindOf(mode: string): EntryKind | undefined {
  if (/^0+$/u.test(mode)) return undefined
  if (mode === '120000') return 'link'
  return mode === '160000' ? 'submodule' : 'file'
}

/**
 * The difference a raw diff's status letter names; a copy or a retype reads as modified.
 * @param status - The status.
 * @returns The difference a raw diff's status letter names.
 */
function differenceOf(status: string): PathChange['difference'] {
  if (status === 'A') return 'added'
  return status === 'D' ? 'deleted' : 'modified'
}

/** Git's diff options every listing takes: raw, NUL-separated, every gitlink whatever the config. */
const diffOptions = ['--relative', '--raw', '-z', '--ignore-submodules=none']

/**
 * The path changes `git diff` gives for `args`, from the workspace's folder and none outside it. A
 * bumped gitlink is listed even where git's config (diff.ignoreSubmodules) would hide it.
 *
 * @param ws - The checkout.
 * @param args - The arguments.
 * @param index - Whether it reads the index git was given.
 * @returns The path changes `git diff` gives for `args`, from the workspace's folder and none
 *   outside it.
 * @throws ToolError GIT_FAILED when git fails.
 */
export function diffChanges(ws: Workspace, args: readonly string[], index = false): PathChange[] {
  return confirmedMoves(rawChanges(gitOut(ws, ['diff', ...diffOptions, ...args], index)))
}

/**
 * The changes with each sidecar rename (.import, .uid) whose source file didn't move the same way
 * read as a deletion and an addition: unrelated sidecars share their importer's boilerplate, so
 * git's similarity guess pairs them though nothing moved.
 * @param changes - The changes.
 * @returns The changes with each sidecar rename.
 */
function confirmedMoves(changes: readonly PathChange[]): PathChange[] {
  const movedTo = new Map(
    changes.flatMap(({ from, path }): [string, string][] =>
      from === undefined ? [] : [[from, path]],
    ),
  )
  return changes.flatMap((change): PathChange[] => {
    const {
      from,
      path,
      entry: { before, after },
    } = change
    if (from === undefined || before === undefined || after === undefined) return [change]
    const oldSource = sourceOf(from)
    const newSource = sourceOf(path)
    if (oldSource === from && newSource === path) return [change]
    const sameSidecar = from.slice(oldSource.length) === path.slice(newSource.length)
    if (sameSidecar && movedTo.get(oldSource) === newSource) return [change]
    return [
      { path: from, difference: 'deleted', entry: { before } },
      { path, difference: 'added', entry: { after } },
    ]
  })
}

/** A `git diff --raw -z` record: its modes, then a rename's two paths or a status and a path. */
const rawRecord =
  /:(?<before>\d+) (?<after>\d+) \S+ \S+ (?:R\d*\0(?<from>[^\0]*)\0(?<to>[^\0]*)|(?<status>[A-Z])\d*\0(?<path>[^\0]*))\0/gu
const modes = { before: z.string(), after: z.string() }
const recordFields = z.union([
  z.object({ ...modes, from: z.string(), to: z.string() }),
  z.object({ ...modes, status: z.string(), path: z.string() }),
])

/**
 * The path changes in `git diff --raw -z` output.
 * @param output - The output.
 * @returns The path changes in `git diff --raw -z` output.
 */
function rawChanges(output: string): PathChange[] {
  return [...output.matchAll(rawRecord)].map(({ groups }): PathChange => {
    const record = recordFields.parse(groups)
    const entry = entryOf(kindOf(record.before), kindOf(record.after))
    return 'from' in record
      ? { path: record.to, difference: 'renamed', from: record.from, entry }
      : { path: record.path, difference: differenceOf(record.status), entry }
  })
}

/** The index's entries that aren't plain files, which git's listings of changes leave short. */
export interface IndexLinks {
  /** The symbolic links' paths. */
  readonly symlinks: readonly string[]
  /** The gitlinks whose folder holds no checkout, each with the commit it pins. */
  readonly unpopulated: ReadonlyMap<string, string>
}

/**
 * The index's symbolic links and unpopulated gitlinks, in one listing.
 * @param ws - The checkout.
 * @returns The index's links.
 */
export function indexLinks(ws: Workspace): IndexLinks {
  const symlinks: string[] = []
  const unpopulated = new Map<string, string>()
  for (const line of gitOut(ws, ['ls-files', '-s', '-z']).split('\0')) {
    const path = line.slice(line.indexOf('\t') + 1)
    if (line.startsWith('120000 ')) symlinks.push(path)
    // The line is `160000 <commit> <stage>\t<path>`.
    else if (line.startsWith('160000 ') && !existsSync(join(ws.root, path, '.git')))
      unpopulated.set(path, line.slice(7, line.indexOf(' ', 7)))
  }
  return { symlinks, unpopulated }
}

/**
 * The working tree's change from `base`, untracked files aside. An unpopulated submodule is as the
 * index pins it: git diffs one whose folder is gone as absent, missing a gitlink added or moved.
 *
 * @param ws - The checkout.
 * @param base - The base.
 * @param unpopulated - The index's unpopulated gitlinks, when the caller has read them.
 * @returns The working tree's change from `base`, untracked files aside.
 */
export function worktreeChanges(
  ws: Workspace,
  base: string,
  unpopulated: ReadonlyMap<string, string> = indexLinks(ws).unpopulated,
): PathChange[] {
  const listed = diffChanges(ws, ['-M', base])
  if (unpopulated.size === 0) return listed
  const pinned = diffChanges(ws, ['--cached', '--no-renames', base])
  return [
    ...listed.filter((change) => !unpopulated.has(change.path)),
    ...pinned.filter((change) => unpopulated.has(change.path)),
  ]
}

/**
 * The untracked files git doesn't ignore, each added; a nested checkout as a submodule.
 * @param ws - The checkout.
 * @returns The untracked files git doesn't ignore, each added.
 */
export function untrackedChanges(ws: Workspace): PathChange[] {
  return gitOut(ws, ['ls-files', '-z', '--others', '--exclude-standard'])
    .split('\0')
    .flatMap((listed): PathChange[] => {
      if (listed === '') return []
      if (listed.endsWith('/'))
        return [{ path: listed.slice(0, -1), difference: 'added', entry: { after: 'submodule' } }]
      const stat = lstatSync(join(ws.root, listed), { throwIfNoEntry: false })
      if (stat === undefined) return []
      const after = stat.isSymbolicLink() ? 'link' : 'file'
      return [{ path: listed, difference: 'added', entry: { after } }]
    })
}

/**
 * The changes as one list sorted by path, each path once and none private to a tool: a path both
 * deleted and added (untracked after `git rm --cached`) is modified.
 * @param changes - The changes.
 * @returns The changes as one list sorted by path, each path once and none private to a tool.
 */
export function settled(changes: readonly PathChange[]): PathChange[] {
  const byPath = new Map<string, PathChange>()
  for (const change of changes) {
    if (privatePath(change.path)) continue
    const known = byPath.get(change.path)
    byPath.set(
      change.path,
      known === undefined
        ? change
        : {
            path: change.path,
            difference: 'modified',
            entry: entryOf(known.entry.before, change.entry.after),
          },
    )
  }
  return [...byPath.values()].toSorted((a, b) => Number(a.path > b.path) - Number(a.path < b.path))
}
