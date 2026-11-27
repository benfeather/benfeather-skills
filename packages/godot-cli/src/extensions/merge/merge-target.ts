import { git, ToolError, type Workspace } from 'dev-runtime'

import { subfolderRefusal, workspace } from '../../core/context.ts'
import type { TestVerdict } from '../../game-tests/test-verdict.ts'
import type { StorePrune } from '../../jobs/retention.ts'
import type { VerdictData } from '../../verdict/verdict.ts'
import type { ScenarioChoice } from './merge-scenarios.ts'
import type { KeptScratch } from './merge-scratch.ts'

// ---- merge: a coordinator's landing of a finished branch as a pull request ----

/** The fields a PR's body is written from, besides closes and refs; a rerun needs none it kept. */
export interface PrFields {
  readonly title?: string | undefined
  readonly summary?: string | undefined
  readonly before?: string | undefined
  readonly after?: string | undefined
  readonly playtest?: string | undefined
  readonly door?: 'one-way' | 'two-way' | undefined
  readonly blastRadius?: string | undefined
}

/** PrFields' names, in the order a missing one is named. */
export const prFields = [
  'title',
  'summary',
  'before',
  'after',
  'playtest',
  'door',
  'blastRadius',
] as const satisfies readonly (keyof PrFields)[]

/** The evidence item prefix that cites a failed job (failed:<id>), its known failures accepted. */
export const acceptedFailed = 'failed:'

export interface MergeInput extends PrFields {
  readonly branch: string
  /** The branch to land on, in whichever checkout holds it; else the main checkout's current one. */
  readonly into?: string | undefined
  readonly evidence: readonly string[]
  readonly as?: string | undefined
  readonly closes: readonly number[]
  /** The issues the PR is part of without closing them, such as a chunk's ticket. */
  readonly refs: readonly number[]
  readonly humanCheck: boolean
  readonly noRefresh: boolean
  readonly keep: boolean
  /** Add the whole smoke suite to the scenarios the diff calls for, whatever the branch changed. */
  readonly smoke: boolean
  /** Play the sweeps scenario affected names for the diff too. */
  readonly sweeps: boolean
  /** A profile suite to play beside the scenarios the diff calls for, such as the always-run set. */
  readonly suite?: string | undefined
  readonly wait: number
  readonly classWait: number
}

/** How the editor reread the merged files: refreshed, imported, or the failure the gate is left. */
export type MergeRefresh =
  | { readonly editor: unknown }
  | { readonly import: unknown }
  | { readonly failed: string | { readonly code: string; readonly message: string } }

/** How the main checkout's branch came into the branch before its push. */
export interface BranchUpdate {
  /** Already landed: the branch is in the main checkout's branch on the remote already. */
  readonly state: 'up to date' | 'merge commit' | 'already landed'
  readonly from: string
  /** The commit the checks judged, which merge pushes. */
  readonly to: string
  /** The target's tip the branch was merged with and checked against, which the PR's head must hold. */
  readonly target: string
}

export interface PullRequest {
  readonly number: number
  readonly url: string
  /** Opened by this run, rather than found open from an earlier one. */
  readonly created: boolean
  /** Found open, its title and body written again from this run's fields and evidence. */
  readonly rewritten: boolean
  readonly labels: readonly string[]
  /** Approved by a review from someone other than its author (or GitHub's review decision). */
  readonly approved: boolean
}

/** A cleanup step that runs once GitHub has merged the PR, each of which a failure only warns of. */
export type CleanupStep =
  | 'close-issues'
  | 'forget-input'
  | 'worktree'
  | 'branch'
  | 'remote-branch'
  | 'prune'

/** A cleanup step that failed after the merge landed: the run still ends merged. */
export interface MergeWarning {
  readonly step: CleanupStep
  /** The failure's error code, as an error result would carry it. */
  readonly code: string
  readonly message: string
}

export interface MergeReport {
  /** Null until the run ends: merged, or awaiting-human on a PR held for the human's approval. */
  readonly state: 'merged' | 'awaiting-human' | null
  readonly branch: string
  readonly into: string
  readonly remote: string
  readonly worktree: string | null
  readonly evidence: readonly {
    readonly item: string
    readonly kind: 'job' | 'path'
    readonly copiedTo: string
    /** A job cited as failed (failed:<id>): what it failed on, from its result. */
    readonly failed?: string
  }[]
  readonly update: BranchUpdate | null
  /** The GUT tests run before the push and why, or null before that step. */
  readonly tests: TestVerdict | null
  /** The scenarios played before the push and why, or null when none were due (no smoke suite). */
  readonly scenarios: ScenarioChoice | null
  /** The checks' verdict (merge-checks.ts), once they ran: a case each check. */
  readonly verdict?: VerdictData['verdict']
  readonly cases?: VerdictData['cases']
  readonly pushed: {
    readonly remote: string
    readonly branch: string
    readonly commit: string
  } | null
  readonly pr: PullRequest | null
  readonly pulled: { readonly from: string; readonly to: string } | null
  readonly refresh: MergeRefresh | null
  readonly removed: { readonly worktree: string | null; readonly branch: string } | null
  /** The issues this run closed itself, as the PR's base isn't the default branch; else empty. */
  readonly closed: readonly number[]
  /** The worktree's jobs copied into the landing checkout's store as it went, by id. */
  readonly adoptedJobs: readonly string[]
  /** Absolute path to the store that adopted the removed worktree's jobs. */
  readonly adoptedJobsStore?: string
  /** The ignored scratch merge moved out of the removed worktree, when it held any (merge-scratch). */
  readonly scratch?: KeptScratch
  /** The old jobs and evidence copies the main checkout's store dropped once the branch landed. */
  readonly pruned?: StorePrune
  /** The cleanup steps that failed after the merge, in the order they ran; else empty. */
  readonly warnings: readonly MergeWarning[]
  readonly next: string | null
}

export function succeeds(root: string, args: readonly string[]): boolean {
  try {
    git(root, [...args])
    return true
  } catch {
    return false
  }
}

/** The root of the checkout that has `branch` checked out, the main one included; null for none. */
export function branchWorktree(ws: Workspace, branch: string): string | null {
  let path: string | null = null
  for (const line of git(ws.root, ['worktree', 'list', '--porcelain']).split('\n')) {
    if (line.startsWith('worktree ')) path = line.slice('worktree '.length)
    else if (line === `branch refs/heads/${branch}`) return path
  }
  return null
}

export interface MergeTarget {
  readonly into: string
  readonly remote: string
  readonly worktree: string | null
}

/**
 * The checkout a merge lands in: given `into`, the one that has it checked out, wherever merge
 * runs; else the main checkout, refusing a worktree, so a worker's merge never lands on its own
 * branch unasked.
 */
export function landingCheckout(ws: Workspace, into: string | undefined): Workspace {
  if (ws.gitRoot === null) throw new ToolError('GIT_REQUIRED', 'merge needs a Git repository.')
  const refusal = subfolderRefusal(ws, 'merge', 'Land the branch with git and gh instead.')
  if (refusal !== undefined) throw refusal
  if (into === undefined || into === '') {
    if (ws.isWorktree)
      throw new ToolError(
        'MERGE_MAIN_CHECKOUT_ONLY',
        "Run merge in the main checkout, or give --into <branch> to land on a branch a worktree holds (this worktree's own included).",
        { mainRoot: ws.mainRoot },
      )
    return ws
  }
  const root = branchWorktree(ws, into)
  if (root === null)
    throw new ToolError(
      'MERGE_TARGET_NOT_CHECKED_OUT',
      `No checkout has ${into} checked out, and merge pulls the landed PR into the one that does: check it out in a worktree (git worktree add <path> ${into}), then run merge again.`,
    )
  return root === ws.root ? ws : workspace(root)
}

/**
 * The landing checkout's branch, refusing a detached HEAD, a missing branch, or one merge may not
 * push as a PR's head: the landing branch itself, or the repository's default branch.
 */
function currentBranch(ws: Workspace, branch: string, defaultBranch: () => string): string {
  const into = git(ws.root, ['branch', '--show-current'])
  if (!into) throw new ToolError('DETACHED_HEAD', `${ws.root} is not on a branch.`)
  if (!succeeds(ws.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]))
    throw new ToolError('BRANCH_NOT_FOUND', `No branch ${branch}.`)
  if (branch === into) throw new ToolError('INVALID_ARGUMENT', `${branch} is the current branch.`)
  if (branch === defaultBranch())
    throw new ToolError(
      'INVALID_ARGUMENT',
      `${branch} is the repository's default branch, which merge never pushes as a PR's head; nothing pushed. Land a topic branch instead, or bring ${branch} into ${into} with git.`,
    )
  return into
}

/**
 * Where the branch lands: the landing checkout's branch, its remote, and the branch's worktree.
 *
 * @param defaultBranch - Reads the repository's default branch (merge-pr.ts defaultBranch).
 * @throws ToolError DETACHED_HEAD, BRANCH_NOT_FOUND, or INVALID_ARGUMENT for a branch that is the
 *   landing branch or the default branch, before anything runs.
 */
export function mergeTarget(
  ws: Workspace,
  branch: string,
  defaultBranch: () => string,
): MergeTarget {
  const into = currentBranch(ws, branch, defaultBranch)
  let remote = 'origin'
  try {
    remote = git(ws.root, ['config', `branch.${into}.remote`])
  } catch {
    /* No upstream: origin. */
  }
  return { into, remote, worktree: branchWorktree(ws, branch) }
}

/** The files a merge in progress still needs: unresolved, or resolved but not added. */
export interface UnfinishedFiles {
  readonly conflicts: readonly string[]
  readonly unstaged: readonly string[]
}

export function unfinishedFiles(root: string): UnfinishedFiles {
  const list = (args: readonly string[]) =>
    git(root, [...args])
      .split('\n')
      .filter(Boolean)
  const conflicts = list(['diff', '--name-only', '--diff-filter=U'])
  const unstaged = list(['diff', '--name-only']).filter((file) => !conflicts.includes(file))
  return { conflicts, unstaged }
}

/** Master's merge into the branch, left in progress: state conflicted, the files, what to do. */
export function conflictError(
  report: MergeReport,
  worktree: string,
  files: UnfinishedFiles,
): ToolError {
  const all = [...files.conflicts, ...files.unstaged]
  const next = `Resolve ${all.join(', ')} in ${worktree} and git add them there, then run merge ${report.branch} again, no other argument needed (this run's PR fields and evidence are kept): it commits the merge through the gate and goes on to the PR. (git merge --abort in the worktree gives up on it.)`
  return new ToolError(
    'MERGE_CONFLICT',
    `Merging ${report.remote}/${report.into} into ${report.branch} conflicts; the merge is left in progress in ${worktree}, nothing pushed. ${files.conflicts.length > 0 ? `Conflicted: ${files.conflicts.join(', ')}.` : ''}${files.unstaged.length > 0 ? ` Changed but not added: ${files.unstaged.join(', ')}.` : ''} Next: ${next}`,
    {
      state: 'conflicted',
      branch: report.branch,
      into: report.into,
      worktree,
      conflicts: files.conflicts,
      unstaged: files.unstaged,
      evidence: report.evidence.map((e) => e.copiedTo),
      next,
    },
  )
}
