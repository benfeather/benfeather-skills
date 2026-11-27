import { listJobs, type Job, type Workspace } from 'dev-runtime'

import { pruneJobs } from '../jobs/retention.ts'
import { rehomeStagedLogs } from '../verify/rehome-staged-logs.ts'
import { onStagedTree } from '../verify/staged-tree.ts'
import type { Context } from './operations.ts'
import { withStagedExtensions } from './with-staged-extensions.ts'

/** Runs the gate in its snapshot and maps the finished job's log paths to its checkout. */
export function withStagedGate(
  source: Workspace,
  job: Job | undefined,
  invoke: (target: Workspace, snapshot?: Context['snapshot']) => Promise<unknown>,
): Promise<unknown> {
  return onStagedTree(source, async (target, staged) => {
    try {
      if (job !== undefined) {
        const previous = listJobs(source).filter(({ id }) => id !== job.record.id)
        pruneJobs(source, job.record.operation, previous, target)
      }
      const snapshot = staged === undefined ? undefined : { source, ...staged }
      return await withStagedExtensions(target, () => invoke(target, snapshot))
    } finally {
      rehomeStagedLogs(job, target.root, source.root)
    }
  })
}
