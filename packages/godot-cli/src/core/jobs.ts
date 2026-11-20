// godot-dev's jobs: dev-runtime's, pruned to the profile's `jobs` retention as each one starts.

import { Job, type Workspace } from 'dev-runtime'

import { pruneJobs } from '../jobs/retention.ts'

/**
 * Starts a job of `operation` in the checkout's store, queued for the checkout lease when `queued`,
 * removing older jobs of the operation past the profile's retention.
 */
export function startJob(ws: Workspace, operation: string, input: unknown, queued = false): Job {
  return new Job(ws, operation, input, {
    queued,
    prune: (previous) => {
      pruneJobs(ws, operation, previous)
    },
  })
}
