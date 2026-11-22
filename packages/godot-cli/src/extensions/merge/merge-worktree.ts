// The landed branch's worktree removed, once its scratch and jobs are moved out of it.
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { git, ToolError } from 'dev-runtime'

import { workspace } from '../../core/context.ts'
import type { Context } from '../../core/operations.ts'
import { adoptJobs } from '../../jobs/retention.ts'
import { keepScratch } from './merge-scratch.ts'
import type { MergeReport } from './merge-target.ts'

/**
 * Removes the merged worktree, after moving its ignored scratch into `scratchFolder` and adopting
 * its jobs; one with uncommitted work, or whose scratch or jobs could not be moved, is kept.
 */
export function removeWorktree(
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
