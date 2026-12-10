// The profile's retention of jobs and evidence, and its free disk space thresholds.

import { z } from 'zod'

export const jobsSchema = z
  .object({
    keep: z
      .number()
      .int()
      .min(1)
      .default(20)
      .describe(
        'How many of the newest jobs of each operation to keep; older finished jobs that no evidence pins are removed when a job starts. Default 20.',
      ),
    prune: z
      .boolean()
      .default(true)
      .describe(
        'Whether to remove old jobs and evidence copies at all; false keeps every one, as GODOT_DEV_KEEP_JOBS=1 does for one run. Default true.',
      ),
    adoptedDays: z
      .number()
      .positive()
      .default(14)
      .describe(
        'How many days to keep the jobs merge and worktree remove copy from a removed worktree, which keep does not count. Default 14.',
      ),
    maxGB: z
      .number()
      .positive()
      .default(8)
      .describe(
        "The job store's size cap in GB (apparent size), which merge and job prune enforce by removing the oldest finished jobs first, never a running or evidence-pinned one or this checkout's newest of an operation. Default 8: about 4 days of the main checkout's adopted jobs at November 2026's rate, well inside disk.warnGB.",
      ),
    evidenceDays: z
      .number()
      .positive()
      .default(14)
      .describe(
        "How many days merge and job prune keep a copy under .tmp/evidence/ (merge's --evidence), counted from its newest change. Default 14, as adoptedDays: ticket comments and PRs cite these paths while their work is live.",
      ),
  })
  .strict()
  .default({ keep: 20, prune: true, adoptedDays: 14, maxGB: 8, evidenceDays: 14 })
  .describe(
    'Retention of job folders under .tmp/godot-dev/jobs/ and evidence under .tmp/evidence/.',
  )

export const diskSchema = z
  .object({
    warnGB: z
      .number()
      .positive()
      .default(20)
      .describe(
        'Free disk space in GB under which doctor warns and names what uses it. Default 20: a worktree takes 2 to 6 GB and a run up to 2 GB, so several agents fill it within a session.',
      ),
    floorGB: z
      .number()
      .positive()
      .default(3)
      .describe(
        'Free disk space in GB under which scenario run, test and verify fail LOW_DISK before starting, rather than failing half-written. Default 3: the largest run seen wrote 1.9 GB.',
      ),
  })
  .strict()
  .default({ warnGB: 20, floorGB: 3 })
  .describe('Free disk space thresholds.')
