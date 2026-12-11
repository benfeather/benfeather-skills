// The paths that differ between two marks of one checkout.

import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { diffChanges, emptyTree, gitOut, gitRun, kindOf } from './change-git.ts'
import { digestKind, type Mark } from './mark.ts'
import { entryOf, type EntryKind, type PathChange } from './path-change.ts'

/**
 * The paths commits changed between the marks' heads, by path.
 *
 * @param ws - The checkout.
 * @param from - Where it starts.
 * @param to - Where it ends.
 * @returns The paths commits changed between the marks' heads, by path.
 * @throws ToolError MARK_INCOMPARABLE when git has no history joining them.
 */
function committedChanges(ws: Workspace, from: Mark, to: Mark): Map<string, PathChange> {
  if (from.head === to.head) return new Map()
  const missing = [from.head, to.head].find(
    (head): head is string =>
      head !== null && !gitRun(ws, ['cat-file', '-e', `${head}^{commit}`]).ok,
  )
  if (missing !== undefined)
    throw new ToolError(
      'MARK_INCOMPARABLE',
      `A mark's commit ${missing} is not in ${ws.root} (a mark of another checkout, or a pruned commit), so the paths changed between the marks cannot be listed; take a new mark in this checkout and compare against that.`,
      { head: missing },
    )
  const diff = diffChanges(ws, ['--no-renames', from.head ?? emptyTree, to.head ?? emptyTree])
  return new Map(diff.map((change) => [change.path, change]))
}

/**
 * What `head`'s tree holds at each of `paths`, by path; none without a head.
 * @param ws - The checkout.
 * @param head - The head.
 * @param paths - The paths.
 * @returns What `head`'s tree holds at each of `paths`, by path.
 */
function treeKinds(ws: Workspace, head: string | null, paths: readonly string[]) {
  const kinds = new Map<string, EntryKind | undefined>()
  if (head === null || paths.length === 0) return kinds
  for (const line of gitOut(ws, ['ls-tree', '-z', head, '--', ...paths]).split('\0')) {
    const tab = line.indexOf('\t')
    if (tab > 0) kinds.set(line.slice(tab + 1), kindOf(line.slice(0, line.indexOf(' '))))
  }
  return kinds
}

/**
 * A change from its two sides' entries; none when neither side holds the path.
 * @param path - The path.
 * @param before - The state before.
 * @param after - The state after.
 * @returns A change from its two sides' entries.
 */
function changeOf(path: string, before?: EntryKind, after?: EntryKind): PathChange[] {
  if (before === undefined && after === undefined) return []
  const difference = before === undefined ? 'added' : after === undefined ? 'deleted' : 'modified'
  return [{ path, difference, entry: entryOf(before, after) }]
}

/**
 * The paths that differ between marks `from` and `to`: each whose digest differs, and each a commit
 * between their heads changed. A move is a deletion and an addition.
 *
 * @param ws - The checkout.
 * @param from - Where it starts.
 * @param to - Where it ends.
 * @returns The paths that differ between marks `from` and `to`.
 * @throws ToolError MARK_INCOMPARABLE when the heads can't be compared.
 */
export function markChanges(ws: Workspace, from: Mark, to: Mark): PathChange[] {
  const committed = committedChanges(ws, from, to)
  const paths = new Set([
    ...Object.keys(from.digests),
    ...Object.keys(to.digests),
    ...committed.keys(),
  ])
  const listed = [...paths].filter((p) => committed.has(p) || from.digests[p] !== to.digests[p])
  // A path no commit changed and one mark left undigested is as both heads hold it.
  const held = treeKinds(
    ws,
    from.head ?? to.head,
    listed.filter((p) => !committed.has(p)),
  )
  const sideKind = (digest: string | undefined, path: string, side: 'before' | 'after') => {
    if (digest !== undefined) return digestKind(digest)
    const change = committed.get(path)
    return change === undefined ? held.get(path) : change.entry[side]
  }
  return listed.flatMap((path) =>
    changeOf(
      path,
      sideKind(from.digests[path], path, 'before'),
      sideKind(to.digests[path], path, 'after'),
    ),
  )
}
