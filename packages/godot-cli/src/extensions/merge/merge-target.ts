import { git, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { subfolderRefusal } from '../../core/context.ts'
import type { TestVerdict } from '../../game-tests/test-verdict.ts'
import type { VerdictData } from '../../verdict/verdict.ts'
import type { ScenarioChoice } from './merge-scenarios.ts'

// ---- merge check: a branch's Godot checks for landing, on the commit that merges its target in ----

/** The evidence item prefix that cites a failed job (failed:<id>), its known failures accepted. */
export const acceptedFailed = 'failed:'

export interface MergeInput {
  readonly branch: string
  /** The branch it lands on; else the main checkout's current one. */
  readonly into?: string | undefined
  readonly evidence: readonly string[]
  readonly as?: string | undefined
  /** Add the whole smoke suite to the scenarios the diff calls for, whatever the branch changed. */
  readonly smoke: boolean
  /** Play the sweeps scenario affected names for the diff too. */
  readonly sweeps: boolean
  /** A profile suite to play beside the scenarios the diff calls for, such as the always-run set. */
  readonly suite?: string | undefined
}

/** How the target came into the branch before its checks. */
export interface BranchUpdate {
  readonly state: 'up to date' | 'merge commit'
  readonly from: string
  /** The commit the checks judged: the one a landing pushes and fast-forwards its target to. */
  readonly to: string
  /** The target's tip the branch was merged with and checked against. */
  readonly target: string
}

/** One evidence item copied into the main checkout's .tmp/evidence/<as>/. */
export interface EvidenceItem {
  readonly item: string
  readonly kind: 'job' | 'path'
  readonly copiedTo: string
  /** A job cited as failed (failed:<id>): what it failed on, from its result. */
  readonly failed?: string
}

export interface MergeReport {
  readonly branch: string
  readonly into: string
  readonly worktree: string
  readonly evidence: readonly EvidenceItem[]
  readonly update: BranchUpdate | null
  /** The GUT tests it ran and why, or null before that step. */
  readonly tests: TestVerdict | null
  /** The scenarios it played and why, or null when none were due (no smoke suite). */
  readonly scenarios: ScenarioChoice | null
  /** The checks' verdict (merge-checks.ts), once they ran: a case each check. */
  readonly verdict?: VerdictData['verdict']
  readonly cases?: VerdictData['cases']
  /** The jobs of the checks that passed, by id, their evidence copied beside the items given. */
  readonly jobs: readonly string[]
  /** The commit the checks passed, once they all did: the one a landing may land. */
  readonly checked: string | null
}

export function succeeds(root: string, args: readonly string[]): boolean {
  try {
    git(root, [...args])
    return true
  } catch {
    return false
  }
}

/**
 * The root of the checkout that has `branch` checked out, the main one included; null for none.
 * @param ws - The checkout.
 * @param branch - The branch.
 * @returns The root of the checkout that has `branch` checked out, the main one included.
 */
function branchWorktree(ws: Workspace, branch: string): string | null {
  let path: string | null = null
  for (const line of git(ws.root, ['worktree', 'list', '--porcelain']).split('\n')) {
    if (line.startsWith('worktree ')) path = line.slice('worktree '.length)
    else if (line === `branch refs/heads/${branch}`) return path
  }
  return null
}

export interface MergeTarget {
  readonly into: string
  readonly worktree: string
}

/**
 * What the branch is checked against: `into`, else the main checkout's current branch, and the
 * worktree that holds the branch, where its checks run.
 *
 * @param ws - The checkout.
 * @param branch - The branch.
 * @param given - What was given.
 * @returns What the branch is checked against.
 * @throws ToolError GIT_REQUIRED, PROJECT_IN_SUBFOLDER, DETACHED_HEAD, BRANCH_NOT_FOUND,
 *   INVALID_ARGUMENT for a branch that is its own target, or MERGE_NEEDS_WORKTREE, before anything
 *   runs.
 */
export function mergeTarget(ws: Workspace, branch: string, given: string | undefined): MergeTarget {
  if (ws.gitRoot === null)
    throw new ToolError('GIT_REQUIRED', 'merge check needs a Git repository.')
  const refusal = subfolderRefusal(ws, 'merge check', 'Check the branch with plain godot instead.')
  if (refusal !== undefined) throw refusal
  const into = given ?? git(ws.mainRoot, ['branch', '--show-current'])
  if (!into) throw new ToolError('DETACHED_HEAD', `${ws.mainRoot} is not on a branch: pass --into.`)
  for (const name of [branch, into])
    if (!succeeds(ws.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]))
      throw new ToolError('BRANCH_NOT_FOUND', `No branch ${name}.`)
  if (branch === into) throw new ToolError('INVALID_ARGUMENT', `${branch} is its own target.`)
  const worktree = branchWorktree(ws, branch)
  if (worktree === null)
    throw new ToolError(
      'MERGE_NEEDS_WORKTREE',
      `${branch} has no worktree to merge ${into} and run its checks in: git worktree add one on it, then run merge check again.`,
    )
  return { into, worktree }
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

/**
 * The target's merge into the branch, left in progress: state conflicted, the files, what to do.
 * @param report - The report.
 * @param files - The files.
 * @returns The target's merge into the branch, left in progress.
 */
export function conflictError(report: MergeReport, files: UnfinishedFiles): ToolError {
  const { worktree } = report
  const all = [...files.conflicts, ...files.unstaged]
  const next = `Resolve ${all.join(', ')} in ${worktree} and git add them there, then run merge check ${report.branch} again: it commits the merge through the commit hooks and runs the checks. (git merge --abort in the worktree gives up on it.)`
  return new ToolError(
    'MERGE_CONFLICT',
    `Merging ${report.into} into ${report.branch} conflicts; the merge is left in progress in ${worktree}. ${files.conflicts.length > 0 ? `Conflicted: ${files.conflicts.join(', ')}.` : ''}${files.unstaged.length > 0 ? ` Changed but not added: ${files.unstaged.join(', ')}.` : ''} Next: ${next}`,
    {
      state: 'conflicted',
      branch: report.branch,
      into: report.into,
      worktree,
      conflicts: files.conflicts,
      unstaged: files.unstaged,
      next,
    },
  )
}
