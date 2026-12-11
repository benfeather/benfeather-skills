import { listJobs, type Workspace } from '@benfeather-skills/engine-runtime'

import { pruneJobs } from '../jobs/retention.ts'
import { rehomeStagedLogs } from '../verify/rehome-staged-logs.ts'
import { onStagedTree } from '../verify/staged-tree.ts'
import { type Job } from './jobs.ts'
import { present } from './narrow.ts'
import type { Context } from './operations.ts'
import { withStagedExtensions } from './with-staged-extensions.ts'

/**
 * Runs the gate, always a job, in its snapshot and maps the finished job's log paths to its
 * checkout.
 * @param source - The source.
 * @param job - The job.
 * @param invoke - The invoke.
 * @returns What it gives.
 */
export function withStagedGate(
  source: Workspace,
  job: Job | undefined,
  invoke: (target: Workspace, snapshot?: Context['snapshot']) => Promise<unknown>,
): Promise<unknown> {
  const gate = present(job, "the staged gate's job")
  const { record } = gate
  return onStagedTree(source, async (target, snapshot) => {
    try {
      const previous = listJobs(source).filter(({ id }) => id !== record.id)
      pruneJobs(source, record.operation, previous, target)
      return await withStagedExtensions(target, () => invoke(target, snapshot))
    } finally {
      rehomeStagedLogs(gate, target.root, source.root)
    }
  })
}
