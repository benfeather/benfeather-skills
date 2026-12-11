// A mark: the state of a checkout kept small enough to store in a job record, so two of them taken
// at different times can name the paths that changed between them.

import { createHash } from 'node:crypto'
import {
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  type Stats,
} from 'node:fs'
import { join } from 'node:path'

import { files, privatePath, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import {
  emptyTree,
  gitOut,
  gitRun,
  headOf,
  inRepository,
  unpopulatedGitlinks,
  untrackedChanges,
  worktreeChanges,
} from './change-git.ts'
import type { EntryKind } from './path-change.ts'

/**
 * The serialisable state of a checkout: its commit, and a digest of each path that differs from it
 * and of each link. A digest reads `<kind>:<hash>`, or `deleted` for a path the commit holds.
 */
export type Mark = {
  readonly kind: 'mark'
  readonly head: string | null
  readonly digests: Readonly<Record<string, string>>
}

const markSchema = z.object({
  kind: z.literal('mark'),
  head: z.string().nullable(),
  digests: z.record(z.string(), z.string()),
})

/** The digest of a path the mark's commit holds but its checkout doesn't. */
export const deletedDigest = 'deleted'

const entryKinds: readonly EntryKind[] = ['file', 'link', 'submodule']

/**
 * The entry a digest stands for; none for a deleted path.
 * @param digest - The digest.
 * @returns The entry a digest stands for.
 */
export function digestKind(digest: string): EntryKind | undefined {
  return entryKinds.find((kind) => digest.startsWith(`${kind}:`))
}

/**
 * The digest of `prefix`, then a file's execute bits (from `mode`) and content.
 * @param prefix - The prefix.
 * @param mode - The mode.
 * @param full - The full path.
 * @returns The digest of `prefix`, then a file's execute bits.
 */
function fileDigest(prefix: string, mode: number, full: string): string {
  return createHash('sha256')
    .update(`${prefix}file\0${(mode & 0o111).toString(8)}\0`)
    .update(readFileSync(full))
    .digest('hex')
}

/**
 * What a link's target is: none for one that doesn't resolve (dangling, looping), else its stat.
 * @param full - The full path.
 * @returns What a link's target is.
 */
function resolved(full: string): Stats | undefined {
  try {
    return statSync(full, { throwIfNoEntry: false })
  } catch {
    return undefined
  }
}

/**
 * The sizes and times of the files under folder `real`, its own private folders aside.
 * @param real - The real.
 * @returns The sizes and times of the files under folder `real`, its own private folders aside.
 */
function folderListing(real: string): string {
  return readdirSync(real, { recursive: true })
    .map(String)
    .filter((name) => !privatePath(name))
    .toSorted()
    .map((name) => {
      const stat = resolved(join(real, name))
      return stat?.isFile() === true
        ? `${name}\0${String(stat.size)}\0${String(stat.mtimeMs)}\0`
        : ''
    })
    .join('')
}

/**
 * A link's digest: its target string, and what the target holds (a file's content, or each file's
 * size and time under a folder that doesn't hold the link), as git sees a link's target string only
 * (#272).
 * @param full - The full path.
 * @returns A link's digest.
 */
function linkDigest(full: string): string {
  const prefix = `link\0${readlinkSync(full)}\0`
  const target = resolved(full)
  if (target?.isFile() === true) return fileDigest(prefix, target.mode, full)
  const hash = createHash('sha256').update(prefix)
  if (target?.isDirectory() !== true) return hash.digest('hex')
  const real = realpathSync(full)
  // A link to a folder holding it would digest the whole checkout: its target string stands alone.
  if (!full.startsWith(`${real}/`)) hash.update(folderListing(real))
  return hash.digest('hex')
}

/**
 * One path's digest as the checkout holds it now; `unpopulated` gives the commit each submodule
 * with no checkout is pinned to.
 * @param ws - The checkout.
 * @param path - The path.
 * @param unpopulated - The unpopulated.
 * @returns One path's digest as the checkout holds it now.
 */
function pathDigest(ws: Workspace, path: string, unpopulated: ReadonlyMap<string, string>): string {
  const hash = createHash('sha256')
  const pinned = unpopulated.get(path)
  if (pinned !== undefined) return `submodule:${hash.update(pinned).digest('hex')}`
  const full = join(ws.root, path)
  const stat = lstatSync(full, { throwIfNoEntry: false })
  if (stat === undefined) return deletedDigest
  if (stat.isSymbolicLink()) return `link:${linkDigest(full)}`
  if (stat.isFile()) return `file:${fileDigest('', stat.mode, full)}`
  // A folder is a submodule: git's diff of it says what changed in it.
  const diff = gitRun(ws, ['diff', 'HEAD', '--', path])
  return `submodule:${hash.update(diff.ok ? diff.out : '').digest('hex')}`
}

/**
 * The paths a mark digests in a checkout: those differing from HEAD, untracked ones, and links.
 * @param ws - The checkout.
 * @param head - The head.
 * @param unpopulated - The unpopulated.
 * @returns The paths a mark digests in a checkout.
 */
function markedPaths(
  ws: Workspace,
  head: string | null,
  unpopulated: ReadonlyMap<string, string>,
): string[] {
  const links = gitOut(ws, ['ls-files', '-s', '-z'])
    .split('\0')
    .flatMap((line) => (line.startsWith('120000 ') ? [line.slice(line.indexOf('\t') + 1)] : []))
  return [...worktreeChanges(ws, head ?? emptyTree, unpopulated), ...untrackedChanges(ws)]
    .flatMap((change) => (change.from === undefined ? [change.path] : [change.path, change.from]))
    .concat(links)
}

/**
 * The checkout's mark now. A folder git doesn't track is marked by every file in it.
 *
 * @param ws - The checkout.
 * @returns The checkout's mark now.
 * @throws ToolError GIT_FAILED when git can't list the checkout.
 */
export function mark(ws: Workspace): Mark {
  const tracked = inRepository(ws)
  const head = tracked ? headOf(ws) : null
  const unpopulated = tracked ? unpopulatedGitlinks(ws) : new Map<string, string>()
  const paths = tracked ? markedPaths(ws, head, unpopulated) : files(ws)
  const kept = [...new Set(paths)].filter((path) => !privatePath(path)).toSorted()
  return {
    kind: 'mark',
    head,
    digests: Object.fromEntries(kept.map((path) => [path, pathDigest(ws, path, unpopulated)])),
  }
}

/**
 * The mark a stored value holds, as a job record keeps one.
 *
 * @param value - The value.
 * @returns The mark a stored value holds, as a job record keeps one.
 * @throws ToolError MARK_UNREADABLE for a value from before marks (an older record) or a damaged
 *   one.
 */
export function readMark(value: unknown): Mark {
  const parsed = markSchema.safeParse(value)
  if (!parsed.success)
    throw new ToolError(
      'MARK_UNREADABLE',
      'This mark was written before marks kept per-path digests, or is damaged, so the paths changed since it cannot be listed; take a new mark (run the job again) and compare against that.',
    )
  return parsed.data
}
