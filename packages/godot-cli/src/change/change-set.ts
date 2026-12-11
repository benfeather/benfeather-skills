// A change set: the paths that differ between two states of a checkout, listed from git.

import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import {
  commitOf,
  diffChanges,
  emptyTree,
  gitFailed,
  gitRun,
  headOf,
  mergeHeads,
  requireCheckout,
  settled,
  untrackedChanges,
  worktreeChanges,
} from './change-git.ts'
import { sideHolds, sideText, type Side } from './change-side.ts'
import { markChanges } from './mark-changes.ts'
import { mark, type Mark } from './mark.ts'
import type { PathChange } from './path-change.ts'

/** A state of the checkout: a commit (any ref git resolves), the working tree, or a mark. */
// oxlint-disable-next-line typescript/no-redundant-type-constituents -- 'worktree' names the one string that is no ref.
export type State = string | 'worktree' | Mark

/** Which change a set lists. */
export type ChangeSource =
  /** HEAD to the working tree, untracked files included. */
  | { readonly kind: 'uncommitted' }
  /** HEAD to the index git uses (GIT_INDEX_FILE when git gives one). */
  | { readonly kind: 'staged' }
  /**
   * The merge base of `ref` and HEAD to the working tree, untracked files included; with `to`, the
   * merge base of `ref` and `to` to the commit `to` names: what `to` changed since it left `ref`.
   */
  | { readonly kind: 'since'; readonly ref: string; readonly to?: string }
  /** Two commits, two marks, or either beside the working tree; never a mark beside a commit. */
  | { readonly kind: 'between'; readonly from: State; readonly to: State }

/** The paths a change source lists, and how to read either side of them. */
export type ChangeSet = {
  readonly source: ChangeSource
  /** Sorted by path, each path once. */
  readonly paths: readonly PathChange[]
  /** The heads a merge being committed brings in; none otherwise. */
  readonly merging: readonly string[]
  /** The change in words: "the uncommitted change", "the change since main (merge base 3f2a1c0)". */
  readonly said: string
  /** Why the set is empty and what would give it a change; set exactly when `paths` is empty. */
  readonly emptyReason?: string
  /** Whether the before side holds `path`, deleted paths included. */
  heldBefore(path: string): boolean
  /** The text a side holds at `path`; none when it holds no file there. */
  text(path: string, side: 'before' | 'after'): string | undefined
}

/** What a source lists, before it becomes a set. */
type Listing = {
  readonly paths: readonly PathChange[]
  readonly before: Side
  readonly after: Side
  readonly said: string
  /** Why it would be empty, naming the fix. */
  readonly empty: string
  readonly merging: readonly string[]
}

const short = (commit: string | null) => (commit === null ? 'no commit' : commit.slice(0, 7))

/**
 * The working tree's change from `base`, untracked files included.
 * @param ws - The checkout.
 * @param base - The base.
 * @returns The working tree's change from `base`, untracked files included.
 */
const fromBase = (ws: Workspace, base: string) => [
  ...worktreeChanges(ws, base),
  ...untrackedChanges(ws),
]

/** A ref as the user named it, beside the commit it was resolved to once. */
type Resolved = { readonly name: string; readonly commit: string }

/**
 * A ref resolved to its commit, keeping its name for messages.
 * @param ws - The checkout.
 * @param name - The name.
 * @returns A ref resolved to its commit, keeping its name for messages.
 */
const resolved = (ws: Workspace, name: string): Resolved => ({ name, commit: commitOf(ws, name) })

/**
 * The commit `ref` and `to` last shared, where `to` left `ref`.
 *
 * @param ws - The checkout.
 * @param ref - The git reference.
 * @param to - Where it ends.
 * @returns The commit `ref` and `to` last shared, where `to` left `ref`.
 * @throws ToolError INVALID_ARGUMENT when the two share no history (git exits 1 and says nothing),
 *   as `to` never left `ref`; GIT_FAILED with git's words when git can't tell, as in a repository
 *   missing a commit.
 */
function mergeBase(ws: Workspace, ref: Resolved, to: Resolved): string {
  const args = ['merge-base', ref.commit, to.commit]
  const run = gitRun(ws, args)
  if (run.ok) return run.out.trim()
  if (run.code !== 1 || run.out !== '' || run.err !== '') throw gitFailed(ws, args, run)
  throw new ToolError(
    'INVALID_ARGUMENT',
    `${to.name} and ${ref.name} share no history, so ${to.name} never left ${ref.name} and has no change since; name a ref ${to.name} was cut from, or compare the two with a between change.`,
    { ref: ref.name, to: to.name },
  )
}

/**
 * The working tree's change since HEAD left `ref`.
 *
 * @param ws - The checkout.
 * @param ref - The git reference.
 * @returns The working tree's change since HEAD left `ref`.
 * @throws ToolError INVALID_ARGUMENT when HEAD shares no history with `ref`; GIT_FAILED when git
 *   can't find their merge base.
 */
function sinceListing(ws: Workspace, ref: string): Listing {
  const from = resolved(ws, ref)
  const head = headOf(ws)
  const merge = mergeBase(ws, from, head === null ? from : { name: 'HEAD', commit: head })
  const said = `the change since ${ref} (merge base ${short(merge)})`
  return {
    paths: fromBase(ws, merge),
    before: { kind: 'tree', commit: merge },
    after: { kind: 'worktree' },
    said,
    empty: `Nothing changed in ${said}; name a ref further back, or make the change first.`,
    merging: mergeHeads(ws),
  }
}

/**
 * What `to` changed since it left `ref`, as git diff ref...to lists it.
 *
 * @param ws - The checkout.
 * @param ref - The git reference.
 * @param to - Where it ends.
 * @returns What `to` changed since it left `ref`, as git diff ref...to lists it.
 * @throws ToolError INVALID_ARGUMENT when the two share no history, as `to` never left `ref`;
 *   GIT_FAILED when git can't find their merge base.
 */
function branchListing(ws: Workspace, ref: string, to: string): Listing {
  const after = resolved(ws, to)
  const merge = mergeBase(ws, resolved(ws, ref), after)
  const said = `the change ${to} made since it left ${ref} (merge base ${short(merge)})`
  return {
    paths: diffChanges(ws, ['-M', merge, after.commit]),
    before: { kind: 'tree', commit: merge },
    after: { kind: 'tree', commit: after.commit },
    said,
    empty: `Nothing changed in ${said}; commit the change on ${to} first, or name a ref further back.`,
    merging: [],
  }
}

/**
 * A change seen from its other side: additions become deletions, and a rename runs back.
 * @param change - The change.
 * @returns A change seen from its other side.
 */
const reversed = (change: PathChange): PathChange => ({
  path: change.from ?? change.path,
  difference:
    change.difference === 'added'
      ? 'deleted'
      : change.difference === 'deleted'
        ? 'added'
        : change.difference,
  ...(change.from === undefined ? {} : { from: change.path }),
  entry: {
    ...(change.entry.after === undefined ? {} : { before: change.entry.after }),
    ...(change.entry.before === undefined ? {} : { after: change.entry.before }),
  },
})

const stateSaid = (state: State) =>
  typeof state === 'object'
    ? `a mark at ${short(state.head)}`
    : state === 'worktree'
      ? 'the working tree'
      : state

/**
 * A state compared with a mark, as a mark: the working tree's is taken now. A commit is refused, as
 * a mark digests what each link points at, which a commit's tree can't give, so every link would
 * read as changed.
 *
 * @param ws - The checkout.
 * @param state - The state.
 * @returns A state compared with a mark, as a mark.
 * @throws ToolError INVALID_ARGUMENT for a commit, naming the states to compare instead.
 */
function asMark(ws: Workspace, state: State): Mark {
  if (typeof state === 'object') return state
  if (state === 'worktree') return mark(ws)
  throw new ToolError(
    'INVALID_ARGUMENT',
    `A mark can't be compared with commit ${state}: a commit keeps no digest of what its links point at, so every link would read as changed; compare two marks, or the commit with the working tree.`,
    { commit: state },
  )
}

/**
 * A state as a side; a commit is resolved, refusing a ref that names none.
 * @param ws - The checkout.
 * @param state - The state.
 * @returns A state as a side.
 */
function sideOf(ws: Workspace, state: State): Side {
  if (typeof state === 'object') return { kind: 'mark', mark: state }
  return state === 'worktree' ? { kind: 'worktree' } : { kind: 'tree', commit: commitOf(ws, state) }
}

/**
 * The commit a tree side holds; none for any other side.
 * @param side - The side.
 * @returns The commit a tree side holds.
 */
const treeCommit = (side: Side) => (side.kind === 'tree' ? side.commit : null)

/**
 * The paths between two states: marks by digest, otherwise as git diffs them.
 * @param ws - The checkout.
 * @param from - Where it starts.
 * @param to - Where it ends.
 * @param sides - The sides.
 * @returns The paths between two states.
 */
function betweenPaths(
  ws: Workspace,
  from: State,
  to: State,
  sides: { readonly before: Side; readonly after: Side },
): PathChange[] {
  if (typeof from === 'object' || typeof to === 'object')
    return markChanges(ws, asMark(ws, from), asMark(ws, to))
  const before = treeCommit(sides.before)
  const after = treeCommit(sides.after)
  if (before === null) return after === null ? [] : fromBase(ws, after).map((c) => reversed(c))
  if (after === null) return fromBase(ws, before)
  return diffChanges(ws, ['-M', before, after])
}

function betweenListing(ws: Workspace, from: State, to: State): Listing {
  if (typeof from !== 'object' || typeof to !== 'object') requireCheckout(ws)
  const before = sideOf(ws, from)
  const after = sideOf(ws, to)
  const said = `the change between ${stateSaid(from)} and ${stateSaid(to)}`
  return {
    paths: betweenPaths(ws, from, to, { before, after }),
    before,
    after,
    said,
    empty: `Nothing changed in ${said}; compare states further apart.`,
    merging: to === 'worktree' ? mergeHeads(ws) : [],
  }
}

function listingOf(ws: Workspace, source: ChangeSource): Listing {
  if (source.kind === 'between') return betweenListing(ws, source.from, source.to)
  requireCheckout(ws)
  if (source.kind === 'since')
    return source.to === undefined
      ? sinceListing(ws, source.ref)
      : branchListing(ws, source.ref, source.to)
  const head = headOf(ws)
  const before: Side = { kind: 'tree', commit: head }
  if (source.kind === 'staged')
    return {
      paths: diffChanges(ws, ['--cached', '-M', head ?? emptyTree], true),
      before,
      after: { kind: 'index' },
      said: 'the staged change',
      empty: `Nothing is staged in ${ws.root}: the index matches HEAD; stage the change with git add first.`,
      merging: mergeHeads(ws),
    }
  return {
    paths: fromBase(ws, head ?? emptyTree),
    before,
    after: { kind: 'worktree' },
    said: 'the uncommitted change',
    empty: `Nothing is uncommitted in ${ws.root}: the working tree matches HEAD; edit a file first, or list committed work since a ref.`,
    merging: mergeHeads(ws),
  }
}

/**
 * The change `source` names in the checkout, listed from git. Never every file in place of a
 * change.
 *
 * @param ws - The checkout.
 * @param source - The source.
 * @returns The change `source` names in the checkout, listed from git.
 * @throws ToolError NOT_A_CHECKOUT for a folder git doesn't track (two marks of it compare by
 *   digest alone), INVALID_ARGUMENT for a ref naming no commit or a mark beside a commit,
 *   GIT_FAILED when git fails, and MARK_INCOMPARABLE for a mark whose commit this repository
 *   lacks.
 */
export function changeSet(ws: Workspace, source: ChangeSource): ChangeSet {
  const listing = listingOf(ws, source)
  const paths = settled(listing.paths)
  const byPath = new Map(paths.map((change) => [change.path, change]))
  return {
    source,
    paths,
    merging: listing.merging,
    said: listing.said,
    ...(paths.length === 0 ? { emptyReason: listing.empty } : {}),
    heldBefore: (path) => {
      const change = byPath.get(path)
      if (change === undefined) return sideHolds(ws, listing.before, path)
      return change.difference !== 'added' && change.difference !== 'renamed'
    },
    text: (path, side) => sideText(ws, side === 'before' ? listing.before : listing.after, path),
  }
}
