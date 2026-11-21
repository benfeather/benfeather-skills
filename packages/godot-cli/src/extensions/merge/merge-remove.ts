import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { git, ToolError } from 'dev-runtime'

import { workspace } from '../../core/context.ts'
import type { Context } from '../../core/operations.ts'
import { editorStop } from '../../editor/operations.ts'
import { adoptJobs, pruneStore } from '../../jobs/retention.ts'
import { evidenceFolder } from './merge-evidence.ts'
import { keepScratch } from './merge-scratch.ts'
import { succeeds, type MergeInput, type MergeReport } from './merge-target.ts'

/**
 * Removes the merged worktree, keeping one with uncommitted work, after moving its ignored scratch
 * into `scratchFolder` and adopting its jobs.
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
      { ...report, uncommitted: left.split('\n') },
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

/**
 * Removes the merged branch: its worktree, after stopping the worktree's own editor and moving its
 * scratch into the run's evidenceFolder's scratch/, the local branch and the remote's copy.
 */
export async function removeMerged(
  ctx: Context,
  report: MergeReport,
  input: Pick<MergeInput, 'as' | 'branch'>,
): Promise<MergeReport> {
  // A worktree's own editor and its display would outlive the checkout they have open.
  if (report.worktree !== null && report.worktree !== '')
    await editorStop({ ...ctx, ws: workspace(report.worktree) }, { grace: 10, main: false })
  // A branch that moved on since the merge holds work the current branch lacks.
  if (!succeeds(ctx.ws.root, ['merge-base', '--is-ancestor', report.branch, 'HEAD']))
    throw new ToolError(
      'BRANCH_KEPT',
      `${report.branch} has commits ${report.into} lacks; kept it and its worktree.`,
      report,
    )
  const adoption =
    report.worktree !== null && report.worktree !== ''
      ? removeWorktree(ctx, report, report.worktree, join(evidenceFolder(ctx.ws, input), 'scratch'))
      : {}
  git(ctx.ws.root, ['branch', '-d', report.branch])
  // GitHub may have deleted it on the merge already.
  succeeds(ctx.ws.root, ['push', report.remote, '--delete', report.branch])
  return {
    ...report,
    ...adoption,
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
