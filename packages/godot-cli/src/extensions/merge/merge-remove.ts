import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { git, ToolError } from 'dev-runtime'

import { workspace } from '../../core/context.ts'
import type { Context } from '../../core/operations.ts'
import { editorStop } from '../../editor/operations.ts'
import { adoptJobs, pruneStore } from '../../jobs/retention.ts'
import { cleanupStep, warn } from './merge-cleanup.ts'
import { evidenceFolder } from './merge-evidence.ts'
import { keepScratch } from './merge-scratch.ts'
import { succeeds, type MergeInput, type MergeReport } from './merge-target.ts'

/**
 * Removes the merged worktree, after moving its ignored scratch into `scratchFolder` and adopting
 * its jobs; one with uncommitted work, or whose scratch or jobs could not be moved, is kept.
 */
function removeWorktree(
  ctx: Context,
  report: MergeReport,
  worktree: string,
  scratchFolder: string,
): Pick<MergeReport, 'adoptedJobs' | 'adoptedJobsStore' | 'scratch'> {
  // Work never committed, a new file never added included, would go with the worktree.
  const left = git(worktree, ['status', '--porcelain'])
  if (left)
    throw new ToolError(
      'WORKTREE_KEPT',
      `${worktree} holds uncommitted work, so it and ${report.branch} were kept: ${left.split('\n').join(', ')}`,
      { uncommitted: left.split('\n') },
    )
  // A worker's ignored patches and probes, left for the next agent, would go with the worktree.
  const scratch = keepScratch(workspace(worktree), scratchFolder)
  // A job ID an issue or commit cites must outlive the worktree that ran it.
  const job = ctx.job?.ws.root === worktree ? ctx.job : undefined
  const adoptedJobs = adoptJobs(workspace(worktree), ctx.ws, job?.record.id)
  const adoptedJobsStore = join(ctx.ws.state, 'jobs')
  // Agents' worktrees are locked, which a removal must override twice.
  const remove = () => git(ctx.ws.root, ['worktree', 'remove', '--force', '--force', worktree])
  if (job === undefined) remove()
  else {
    const { id } = job.record
    const copy = join(adoptedJobsStore, id)
    if (!adoptedJobs.includes(id))
      throw new ToolError('INTERNAL_ERROR', `Could not adopt the running merge job at ${copy}.`)
    job.followCopy(copy, () => {
      try {
        remove()
      } catch (error) {
        // The original still owns the running record if the checkout could not be removed.
        rmSync(copy, { recursive: true, force: true })
        throw error
      }
    })
  }
  return { adoptedJobs, adoptedJobsStore, ...(scratch && { scratch }) }
}

/** Deletes the remote's copy of the merged branch, which GitHub may have deleted on the merge. */
function deleteRemoteBranch(ctx: Context, report: MergeReport): MergeReport {
  try {
    git(ctx.ws.root, ['push', report.remote, '--delete', report.branch])
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('remote ref does not exist')))
      throw error
  }
  return report
}

/**
 * Removes the merged branch: its worktree, after stopping the worktree's own editor and moving its
 * scratch into the run's evidenceFolder's scratch/, the local branch and the remote's copy. Each
 * step that fails is a warning (cleanupStep); a worktree it could not empty keeps its branch.
 */
export async function removeMerged(
  ctx: Context,
  report: MergeReport,
  input: Pick<MergeInput, 'as' | 'branch'>,
): Promise<MergeReport> {
  // A branch that moved on since the merge holds work the current branch lacks.
  if (!succeeds(ctx.ws.root, ['merge-base', '--is-ancestor', report.branch, 'HEAD']))
    return warn(
      report,
      'branch',
      new ToolError(
        'BRANCH_KEPT',
        `${report.branch} has commits ${report.into} lacks; kept it, its worktree and its remote copy.`,
      ),
    )
  const { worktree } = report
  let next = report
  if (worktree !== null && worktree !== '')
    next = await cleanupStep(next, 'worktree', async (r) => {
      // A worktree's own editor and its display would outlive the checkout they have open.
      await editorStop({ ...ctx, ws: workspace(worktree) }, { grace: 10, main: false })
      const scratchFolder = join(evidenceFolder(ctx.ws, input), 'scratch')
      return { ...r, ...removeWorktree(ctx, r, worktree, scratchFolder) }
    })
  // Git refuses to delete a branch a kept worktree has checked out.
  if (next.warnings.length === report.warnings.length)
    next = await cleanupStep(next, 'branch', (r) => {
      git(ctx.ws.root, ['branch', '-d', r.branch])
      return { ...r, removed: { worktree, branch: r.branch } }
    })
  return cleanupStep(next, 'remote-branch', (r) => deleteRemoteBranch(ctx, r))
}

/**
 * Each landing copies jobs and evidence into the main checkout: this keeps .tmp from growing
 * unbounded. A cleanup step.
 */
export const pruneLanded = (ctx: Context, report: MergeReport): Promise<MergeReport> =>
  cleanupStep(report, 'prune', (r) => ({ ...r, pruned: pruneStore(ctx.ws) }))
