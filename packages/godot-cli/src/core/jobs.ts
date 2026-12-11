// godot-cli's jobs: engine-runtime's, with the checkout's mark as their provenance and their artifacts
// sealed as they finish, pruned to the profile's `jobs` retention as each one starts.

import {
  Job as RuntimeJob,
  type JobOptions as RuntimeOptions,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import { mark } from '../change/mark.ts'
import { artifactHashes } from '../jobs/artifact-hashes.ts'
import type { JobRecord } from '../jobs/record.ts'
import { pruneJobs } from '../jobs/retention.ts'

/** How a godot-cli job starts: engine-runtime's options, and whether its run reads Markdown. */
export type JobOptions = Pick<RuntimeOptions, 'queued' | 'prune'> & {
  /** False for a job whose run reads no Markdown file, recorded so its evidence may ignore docs. */
  readonly readsMarkdown?: boolean
}

/** A running godot-cli job: engine-runtime's, marking the checkout and sealing its artifacts. */
export class Job extends RuntimeJob {
  declare readonly record: JobRecord
  constructor(ws: Workspace, operation: string, input: unknown, options: JobOptions = {}) {
    const { readsMarkdown, ...rest } = options
    super(ws, operation, input, {
      ...rest,
      provenance: () => mark(ws),
      seal: (record) => ({ artifactHashes: artifactHashes(record.artifacts) }),
    })
    if (readsMarkdown === false) {
      this.record.readsMarkdown = false
      this.save()
    }
  }
  /**
   * As engine-runtime's, recording the checkout the job ran in as the one it was adopted from.
   * @param directory - The directory.
   * @param removeOriginal - The remove original.
   */
  override followCopy(directory: string, removeOriginal: () => void): void {
    super.followCopy(directory, removeOriginal, { adoptedFrom: this.ws.root })
  }
}

/**
 * Starts a job of `operation` in the checkout's store, queued for the checkout lease when `queued`
 * and recording `readsMarkdown: false`, removing older jobs of the operation past the profile's
 * retention.
 * @param ws - The checkout.
 * @param operation - The operation.
 * @param input - The input.
 * @param options - Its options.
 * @returns The job.
 */
export function startJob(
  ws: Workspace,
  operation: string,
  input: unknown,
  options: Pick<JobOptions, 'queued' | 'readsMarkdown'> &
    Readonly<{ deferRetention?: boolean }> = {},
): Job {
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
