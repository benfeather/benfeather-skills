// merge check's steps in the branch's worktree: commit the target's merge through the commit hooks,
// then run the checks on the commit the branch holds.

import { existsSync } from 'node:fs'

import { git, ToolError, run, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { gitPath, workspace } from '../../core/context.ts'
import { type Context, jobOf } from '../../core/operations.ts'
import { requireSetup } from '../../setup/state.ts'
import { runChecks } from './merge-checks.ts'
import { assertCommitted } from './merge-clean.ts'
import { assertStagedLands } from './merge-preflight.ts'
import {
  conflictError,
  succeeds,
  unfinishedFiles,
  type MergeInput,
  type MergeReport,
} from './merge-target.ts'

/**
 * Runs git with args in the worktree, logged as `name`.
 * @param ctx - The operation's context.
 * @param cwd - The folder it runs in.
 * @param args - The arguments.
 * @param step - The step.
 * @returns The process result.
 */
function gitStep(
  ctx: Context,
  cwd: string,
  args: readonly string[],
  step: Readonly<{ name: string; timeoutMs: number }>,
): Promise<ProcessResult> {
  return run(['git', ...args], {
    cwd,
    env: ctx.env,
    signal: ctx.signal,
    timeoutMs: step.timeoutMs,
    log: jobOf(ctx).log(step.name),
    maxOutput: 200_000,
  })
}

/**
 * Commits the merge in progress in the worktree; its pre-commit hook runs the gate there, once the
 * staged tree is one the checks would take (merge-preflight.ts).
 * @param ctx - The operation's context.
 * @param report - The report.
 */
async function commitThroughGate(ctx: Context, report: MergeReport) {
  const { worktree } = report
  const files = unfinishedFiles(worktree)
  if (files.conflicts.length > 0 || files.unstaged.length > 0) throw conflictError(report, files)
  assertStagedLands(report)
  const result = await gitStep(ctx, worktree, ['commit', '--no-edit'], {
    name: 'git_commit',
    timeoutMs: 1_800_000,
  })
  if (result.exitCode !== 0)
    throw new ToolError(
      'MERGE_COMMIT_FAILED',
      `The gate (most likely) refused the merge of ${report.into} into ${report.branch}; the merge is still staged in ${worktree}. Fix it there, git commit --no-edit, then run merge check ${report.branch} again.`,
      { state: 'gate-failed', worktree, log: result.log, output: result.output.slice(-4000) },
    )
}

/**
 * Starts the target's merge (its tip) into the worktree's branch: true when it left one to commit.
 * @param ctx - The operation's context.
 * @param report - The report.
 * @param target - The target.
 * @returns Whether it does.
 */
async function startMerge(ctx: Context, report: MergeReport, target: string): Promise<boolean> {
  const { worktree } = report
  const message = `Merge branch '${report.into}' into ${report.branch}`
  const result = await gitStep(
    ctx,
    worktree,
    ['merge', '--no-commit', '--no-edit', '-m', message, target],
    { name: 'git_merge', timeoutMs: 300_000 },
  )
  if (result.exitCode !== 0) {
    const files = unfinishedFiles(worktree)
    if (files.conflicts.length > 0) throw conflictError(report, files)
    throw new ToolError(
      'MERGE_FAILED',
      `git merge of ${report.into} failed; nothing merged.`,
      result,
    )
  }
  return existsSync(gitPath(worktree, 'MERGE_HEAD'))
}

/**
 * Commits a merge an earlier run left in the worktree, after checking it holds no other work.
 * @param ctx - The operation's context.
 * @param report - The report.
 * @returns What it gives.
 */
async function finishPending(ctx: Context, report: MergeReport) {
  const pending = existsSync(gitPath(report.worktree, 'MERGE_HEAD'))
  assertCommitted(report.worktree, pending)
  if (!pending) return false
  await commitThroughGate(ctx, report)
  return true
}

/**
 * Brings the target's tip into the branch, committing the merge through the commit hooks in the
 * branch's worktree. The commit the branch then holds is pinned, whichever way it came (a hook may
 * amend the merge's), and the checks run there as verdicts on it, each on its tree's files alone
 * (core/pinned-sources.ts): the gate, the GUT tests its diff reaches, then the scenarios it calls
 * for, a pass on that tree reused. The worktree must still hold that commit, clean, after each. A
 * merge an earlier run left in progress there (a conflict since resolved and added) is committed
 * first.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param report - The report.
 * @returns The merge report.
 */
export async function updateBranch(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
): Promise<MergeReport> {
  const { worktree } = report
  const from = git(worktree, ['rev-parse', 'HEAD'])
  const target = git(worktree, ['rev-parse', `refs/heads/${report.into}`])
  // The gate and the scenarios import the worktree: refused before the merge starts, not after.
  requireSetup(workspace(worktree))
  let committed = await finishPending(ctx, report)
  if (!succeeds(worktree, ['merge-base', '--is-ancestor', target, 'HEAD'])) {
    if (await startMerge(ctx, report, target)) await commitThroughGate(ctx, report)
    committed = true
  }
  const commit = git(worktree, ['rev-parse', 'HEAD'])
  const tree = git(worktree, ['rev-parse', `${commit}^{tree}`])
  const jobs: string[] = []
  const checks = await runChecks(ctx, input, report, {
    worktree,
    commit,
    tree,
    target,
    keep: (jobId) => {
      if (!jobs.includes(jobId)) jobs.push(jobId)
    },
  })
  const state = committed ? 'merge commit' : 'up to date'
  return {
    ...report,
    update: { state, from, to: commit, target },
    ...checks,
    jobs,
    checked: commit,
  }
}
