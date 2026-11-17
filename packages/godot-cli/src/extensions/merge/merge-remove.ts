import { git, ToolError, workspace } from '../../core/context.ts'
import { adoptJobs, pruneStore } from '../../core/job-retention.ts'
import type { Context } from '../../core/operations.ts'
import { succeeds, type MergeReport } from './merge-target.ts'

/** Removes the merged worktree, keeping one with uncommitted work, after adopting its jobs. */
function removeWorktree(ctx: Context, report: MergeReport, worktree: string): readonly string[] {
  // Work never committed, a new file never added included, would go with the worktree.
  const left = git(worktree, ['status', '--porcelain'])
  if (left)
    throw new ToolError(
      'WORKTREE_KEPT',
      `${worktree} holds uncommitted work, so it and ${report.branch} were kept: ${left.split('\n').join(', ')}`,
      { ...report, uncommitted: left.split('\n') },
    )
  // A job ID an issue or commit cites must outlive the worktree that ran it.
  const adoptedJobs = adoptJobs(workspace(worktree), ctx.ws)
  // Agents' worktrees are locked, which a removal must override twice.
  git(ctx.ws.root, ['worktree', 'remove', '--force', '--force', worktree])
  return adoptedJobs
}

/** Removes the merged branch: its worktree, the local branch and the remote's copy. */
export function removeMerged(ctx: Context, report: MergeReport): MergeReport {
  // A branch that moved on since the merge holds work the current branch lacks.
  if (!succeeds(ctx.ws.root, ['merge-base', '--is-ancestor', report.branch, 'HEAD']))
    throw new ToolError(
      'BRANCH_KEPT',
      `${report.branch} has commits ${report.into} lacks; kept it and its worktree.`,
      report,
    )
  const adoptedJobs =
    report.worktree !== null && report.worktree !== ''
      ? removeWorktree(ctx, report, report.worktree)
      : report.adoptedJobs
  git(ctx.ws.root, ['branch', '-d', report.branch])
  // GitHub may have deleted it on the merge already.
  succeeds(ctx.ws.root, ['push', report.remote, '--delete', report.branch])
  return {
    ...report,
    adoptedJobs,
    removed: { worktree: report.worktree, branch: report.branch },
  }
}

/**
 * Each landing copies jobs and evidence into the main checkout: this keeps .tmp from growing
 * unbounded.
 */
export function pruneLanded(ctx: Context, report: MergeReport): MergeReport {
  return { ...report, pruned: pruneStore(ctx.ws) }
}
