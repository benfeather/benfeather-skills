// The paths that differ between two provenances of one checkout, for a reader that judges a job's
// source change by what it could have read.

import { z } from 'zod'

import { git } from './git.ts'
import type { Workspace } from './workspace.ts'

/** The part of a provenance that tells its paths apart. */
const digestsSchema = z.object({
  head: z.string().nullable(),
  fileDigests: z.record(z.string(), z.string()),
})

/** The paths commits changed between revisions `first` and `last`; null when either is unknown. */
function committedChanges(
  ws: Workspace,
  first: string | null,
  last: string | null,
): string[] | null {
  if (first === last) return []
  if (first === null || last === null) return null
  try {
    return git(ws.root, ['diff', '--no-renames', '--name-only', '-z', first, last])
      .split('\0')
      .filter((path) => path !== '')
  } catch {
    return null
  }
}

/**
 * The paths that differ between provenances `before` and `after` of the checkout: those whose
 * uncommitted state differs, and those a commit between their revisions changed. Null when they
 * can't be told apart path by path: a record from before digests, an end that couldn't be read, or
 * a revision git no longer has.
 */
export function sourceChanges(ws: Workspace, before: unknown, after: unknown): string[] | null {
  const start = digestsSchema.safeParse(before)
  const end = digestsSchema.safeParse(after)
  if (!start.success || !end.success) return null
  const from = new Map(Object.entries(start.data.fileDigests))
  const to = new Map(Object.entries(end.data.fileDigests))
  const changed = new Set([...from.keys(), ...to.keys()].filter((p) => from.get(p) !== to.get(p)))
  const committed = committedChanges(ws, start.data.head, end.data.head)
  if (committed === null) return null
  return [...new Set([...changed, ...committed])].toSorted()
}
