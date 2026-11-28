import { existsSync } from 'node:fs'

import { git, ToolError, run, type ProcessResult } from 'dev-runtime'

import { changeSet } from '../../change/change-set.ts'
import { gitPath, workspace } from '../../core/context.ts'
import { type Context, jobOf } from '../../core/operations.ts'
import { touchedPaths } from '../../core/touched-paths.ts'
import { requireSetup } from '../../setup/state.ts'
import { assertLandsChecked, runChecks } from './merge-checks.ts'
import { assertCommitted } from './merge-clean.ts'
import { assertStagedLands } from './merge-preflight.ts'
import {
  conflictError,
  succeeds,
  unfinishedFiles,
  type MergeInput,
  type MergeReport,
  // oxlint-disable-next-line import/max-dependencies -- change selection is no longer dev-runtime's (#350).
} from './merge-target.ts'

/** The remote's copy of the main checkout's branch. */
const upstream = (report: MergeReport) => `${report.remote}/${report.into}`

/** The end of a failed step's output, for its error's details. */
export const tail = (output: string): string => output.slice(-4000)

/**
 * Refuses when the checkout at root (what names it) holds uncommitted changes to a path the branch
 * changes since it left that checkout's HEAD, as git pull would; its other uncommitted changes stay
 * in place through the merge.
 *
 * @throws ToolError UNCOMMITTED_CHANGES naming the paths, and INVALID_ARGUMENT when the branch
 *   shares no history with HEAD.
 */
export function assertUntouched(root: string, what: string, branch: string): void {
  const ws = workspace(root)
  const changed = new Set(
    changeSet(ws, { kind: 'since', ref: 'HEAD', to: branch }).paths.flatMap(touchedPaths),
  )
  const local = changeSet(ws, { kind: 'uncommitted' }).paths.flatMap(touchedPaths)
  const files = [...new Set(local)].filter((path) => changed.has(path))
  if (files.length > 0)
    throw new ToolError(
      'UNCOMMITTED_CHANGES',
      `${what} has uncommitted changes to ${files.join(', ')}, which ${branch} changes; nothing merged. Commit or stash them, then run merge again.`,
      { root, files },
    )
}

/** Runs git with args in cwd, logged as `step` (its log name, or that with its own timeout). */
export function gitStep(
  ctx: Context,
  cwd: string,
  args: readonly string[],
  step: string | Readonly<{ name: string; timeoutMs: number }>,
): Promise<ProcessResult> {
  const { name, timeoutMs } = typeof step === 'string' ? { name: step, timeoutMs: 300_000 } : step
  return run(['git', ...args], {
    cwd,
    env: ctx.env,
    signal: ctx.signal,
    timeoutMs,
    log: jobOf(ctx).log(name),
    maxOutput: 200_000,
  })
}

/**
 * Commits the merge in progress in the worktree; its pre-commit hook runs the gate there, once the
 * staged tree is one merge's checks would take (merge-preflight.ts).
 */
async function commitThroughGate(ctx: Context, report: MergeReport, worktree: string) {
  const files = unfinishedFiles(worktree)
  if (files.conflicts.length > 0 || files.unstaged.length > 0)
    throw conflictError(report, worktree, files)
  assertStagedLands(report, worktree)
  const result = await gitStep(ctx, worktree, ['commit', '--no-edit'], {
    name: 'git_commit',
    timeoutMs: 1_800_000,
  })
  if (result.exitCode !== 0)
    throw new ToolError(
      'MERGE_COMMIT_FAILED',
      `The gate (most likely) refused the merge of ${report.remote}/${report.into} into ${report.branch}; the merge is still staged in ${worktree} and nothing was pushed. Fix it there, git commit --no-edit, then run merge ${report.branch} again.`,
      { state: 'gate-failed', worktree, log: result.log, output: tail(result.output) },
    )
}

/** The branch's worktree, which merging master in or running the gate needs. */
function needWorktree(report: MergeReport, why: string): string {
  if (report.worktree === null)
    throw new ToolError(
      'MERGE_NEEDS_WORKTREE',
      `${report.branch} has no worktree to ${why} in: git worktree add one on it, then run merge again.`,
    )
  return report.worktree
}

/**
 * Starts the target's merge (its tip, as fetched) into the worktree's branch: true when it left one
 * to commit.
 */
async function startMerge(
  ctx: Context,
  report: MergeReport,
  at: Readonly<{ worktree: string; target: string }>,
): Promise<boolean> {
  const { worktree } = at
  const message = `Merge remote-tracking branch '${upstream(report)}' into ${report.branch}`
  const result = await gitStep(
    ctx,
    worktree,
    ['merge', '--no-commit', '--no-edit', '-m', message, at.target],
    'git_merge',
  )
  if (result.exitCode !== 0) {
    const files = unfinishedFiles(worktree)
    if (files.conflicts.length > 0) throw conflictError(report, worktree, files)
    throw new ToolError(
      'MERGE_FAILED',
      `git merge of ${upstream(report)} failed; nothing merged.`,
      result,
    )
  }
  return existsSync(gitPath(worktree, 'MERGE_HEAD'))
}

/** Commits a merge an earlier run left in the worktree, after checking it holds no other work. */
async function finishPending(ctx: Context, report: MergeReport, worktree: string) {
  const pending = existsSync(gitPath(worktree, 'MERGE_HEAD'))
  assertCommitted(worktree, pending)
  if (!pending) return false
  await commitThroughGate(ctx, report, worktree)
  return true
}

/**
 * Fetches the remote's copy of the main checkout's branch: the report as already landed when the
 * branch is in it (its PR merged by an earlier run), else null.
 */
export async function fetchLanded(ctx: Context, report: MergeReport): Promise<MergeReport | null> {
  const fetched = await gitStep(
    ctx,
    ctx.ws.root,
    ['fetch', report.remote, report.into],
    'git_fetch',
  )
  if (fetched.exitCode !== 0)
    throw new ToolError(
      'FETCH_FAILED',
      `git fetch ${report.remote} ${report.into} failed.`,
      fetched,
    )
  if (!succeeds(ctx.ws.root, ['merge-base', '--is-ancestor', report.branch, upstream(report)]))
    return null
  return landedReport(ctx.ws.root, report)
}

/** The report as already landed: the branch at its tip, the target at the remote's as fetched. */
export function landedReport(root: string, report: MergeReport): MergeReport {
  const tip = git(root, ['rev-parse', report.branch])
  const target = git(root, ['rev-parse', upstream(report)])
  return { ...report, update: { state: 'already landed', from: tip, to: tip, target } }
}

/**
 * Brings the target (the remote's copy of the main checkout's branch, at its tip as fetched) into
 * the branch, committing the merge through the commit hooks in the branch's worktree. The commit
 * the branch then holds is pinned, whichever way it came (a hook may amend the merge's), and the
 * checks run there as verdicts on it, each on its tree's files alone (core/pinned-sources.ts): the
 * gate, the GUT tests its diff reaches, then the scenarios it calls for, a pass on that tree
 * reused. The worktree must still hold that commit, clean, after each, and it is the commit pushed.
 * A merge an earlier run left in progress there (a conflict since resolved and added) is committed
 * first.
 */
export async function updateBranch(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
): Promise<MergeReport> {
  const from = git(ctx.ws.root, ['rev-parse', report.branch])
  const target = git(ctx.ws.root, ['rev-parse', upstream(report)])
  // The gate and the scenarios import the worktree: refused before the merge starts, not after.
  if (report.worktree !== null) requireSetup(workspace(report.worktree))
  let committed = report.worktree !== null && (await finishPending(ctx, report, report.worktree))
  if (!succeeds(ctx.ws.root, ['merge-base', '--is-ancestor', target, report.branch])) {
    const worktree = needWorktree(report, `merge ${upstream(report)}`)
    if (await startMerge(ctx, report, { worktree, target }))
      await commitThroughGate(ctx, report, worktree)
    committed = true
  }
  const worktree = needWorktree(report, 'run the gate')
  const commit = git(worktree, ['rev-parse', 'HEAD'])
  const tree = git(worktree, ['rev-parse', `${commit}^{tree}`])
  const verdicts = await runChecks(ctx, input, report, { worktree, commit, tree, target })
  const state = committed ? 'merge commit' : 'up to date'
  return { ...report, update: { state, from, to: commit, target }, ...verdicts }
}

/** Pushes the commit as the branch, never the branch's ref, which may have moved since. */
async function pushCommit(ctx: Context, report: MergeReport, commit: string): Promise<MergeReport> {
  const result = await gitStep(
    ctx,
    ctx.ws.root,
    ['push', report.remote, `${commit}:refs/heads/${report.branch}`],
    'git_push',
  )
  if (result.exitCode !== 0)
    throw new ToolError('PUSH_FAILED', `The push of ${report.branch} failed; no PR opened.`, {
      ...report,
      output: tail(result.output),
    })
  return { ...report, pushed: { remote: report.remote, branch: report.branch, commit } }
}

/**
 * Pushes the commit the checks judged as the branch, once the branch still stands there holding the
 * target's tip they ran against (merge-checks.ts assertLandsChecked); gh pr merge then lands it
 * only while it is still the PR's head (--match-head-commit), and the report names it.
 *
 * @throws ToolError as assertLandsChecked does, nothing pushed; PUSH_FAILED.
 */
export async function pushChecked(ctx: Context, report: MergeReport): Promise<MergeReport> {
  const commit = assertLandsChecked(ctx.ws.root, report)
  const pushed = await pushCommit(ctx, report, commit)
  return pushed
}
