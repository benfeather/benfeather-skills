// godot-dev's jobs: dev-runtime's, pruned to the profile's `jobs` retention as each one starts.
// Each start first prunes the slot pools of repositories nothing uses.

import { Job, prunePools, type JobOptions, type Workspace } from 'dev-runtime'

import { pruneJobs } from '../jobs/retention.ts'

/**
 * Starts a job of `operation` in the checkout's store, queued for the checkout lease when `queued`
 * and recording `readsMarkdown: false`, removing older jobs of the operation past the profile's
 * retention. Before the job is recorded, it removes the machine's slot pools nothing uses
 * (prunePools, which never throws).
 */
export function startJob(
  ws: Workspace,
  operation: string,
  input: unknown,
  options: Pick<JobOptions, 'queued' | 'readsMarkdown'> &
    Readonly<{ deferRetention?: boolean }> = {},
): Job {
  prunePools()
  const { deferRetention, ...jobOptions } = options
  return new Job(ws, operation, input, {
    ...jobOptions,
    ...(deferRetention === true
      ? {}
      : {
          prune: (previous) => {
            pruneJobs(ws, operation, previous)
          },
        }),
  })
}
