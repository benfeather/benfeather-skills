import {
  ToolError,
  inspectJob,
  listJobs,
  settledJob,
  unsettled,
  cancelJob,
  describeWait,
} from 'dev-runtime'
import { z } from 'zod'

import { godotPool } from '../core/engine-limits.ts'
import { pruneStore } from '../core/job-retention.ts'
import { fullJob, jobLogs, jobRow, passedBrief, summarizeJob } from '../core/job-view.ts'
import { define } from '../core/operations.ts'

const jobId = z
  .string()
  .describe(
    'The job ID: the jobId field of job start’s (or any job-backed tool’s) result, as job list or a `job:` line prints it. The parameter is named id, not jobId.',
  )

define({
  name: 'job list',
  description:
    'List this checkout’s jobs, newest first, one row each (id, operation, state, start and finish times, input with each list past 8 entries cut to a count and its first entries and each string past 200 characters cut, the error code of a failed one, and waiting: how many Godot slots a running one is queued for, and since when), marking those whose owner died as interrupted and reaping their copies. Use it to find a job ID or see what is still running; job inspect shows one in full.',
  schema: z.object({}).strict(),
  handler: (ctx) => listJobs(ctx.ws).map((job) => jobRow(job)),
})
define({
  name: 'job inspect',
  description:
    'Show one job’s record: state (a running job queued for Godot slots has waiting: how many and since when), then for a finished scenario run, verify, test or check tools job a one-line tally (each run, step or test with its verdict and a scenario’s iteration, failures first, and how many passed), input, provenance and result, with its lists summarised: artifacts (count, the 10 newest) and children, the process groups it started (count, how many run, the 8 running or newest, each command cut to its first and last 4 arguments). Each shown child job includes its ID and log paths. Digests are left out. Poll it to follow a running job or diagnose a failed one; --logs adds the tails of its 20 newest logs, --full returns the whole record.',
  schema: z
    .object({
      id: jobId,
      logs: z
        .boolean()
        .default(false)
        .describe(
          'Add the last 30 lines of the job’s 20 most recently written logs (every log with full), in the order the job opened them; every log stays whole in the job’s folder under .tmp/godot-dev/jobs/. Default false: the record only.',
        ),
      full: z
        .boolean()
        .default(false)
        .describe(
          'Return the record unabridged: every process group with its whole command, every artifact and their digests, and with logs every log’s tail. A verify job’s can exceed 200,000 characters, past an MCP client’s result limit. Default false: lists are summarised.',
        ),
    })
    .strict(),
  positional: ['id'],
  handler: (ctx, input) => {
    const record = inspectJob(ctx.ws, input.id)
    const job = input.full ? fullJob(ctx.ws, record) : summarizeJob(ctx.ws, record)
    return input.logs ? { job, logs: jobLogs(record, input.full) } : job
  },
})
define({
  name: 'job wait',
  description:
    'Block until a job settles, leaving queued (waiting for the checkout lease) and running (passed, failed, cancelled, or interrupted when its owner died) and return it. A job that passed with a tally (scenario runs, verify) comes back as its state, tally and timing alone; any other job, or details: true, comes back summarised as job inspect shows it, with the tally of its runs or steps (2 of 3 steps passed; FAIL docs; ok format, tests) after its state and its result in full, but not the process groups it started, which job inspect lists. Use it instead of polling job inspect in a sleep loop; godot-dev wait matches log lines instead. A failed job still returns ok: read its state and tally. At the timeout it fails with JOB_WAIT_TIMEOUT, naming the job and its state, and, when it is queued for Godot slots, how many, since when and who holds them; its details are the job’s list row; call it again to keep waiting. The default timeout, 100 s, ends inside the Bash tool’s 120 s default; through the Bash tool, give a longer --timeout a longer Bash timeout (600 s at most), or run it in the background.',
  schema: z
    .object({
      id: jobId,
      timeout: z.coerce
        .number()
        .positive()
        .default(100)
        .describe(
          'Seconds to wait for the job to settle before failing with JOB_WAIT_TIMEOUT. Default 100, inside the Bash tool’s 120 s default.',
        ),
      logs: z
        .boolean()
        .default(false)
        .describe(
          'Add the last 30 lines of the job’s 20 most recently written logs, as job inspect --logs does. Default false: the summary only.',
        ),
      details: z
        .boolean()
        .default(false)
        .describe(
          'Return a job that passed summarised in full, its runs or steps included, as a failed one always is. Default false: a pass with a tally returns its state, tally and timing.',
        ),
    })
    .strict(),
  positional: ['id'],
  handler: async (ctx, input) => {
    const record = await settledJob(ctx.ws, input.id, input.timeout * 1000, ctx.signal)
    // A timeout's details are the job's list row: job inspect shows the rest.
    if (unsettled(record))
      throw new ToolError(
        'JOB_WAIT_TIMEOUT',
        `Job ${record.id} (${record.operation}) is still ${record.state} after ${input.timeout} s${record.waiting ? `, ${describeWait(ctx.ws, godotPool(ctx.ws), record.waiting)}` : ''}; wait again, or job cancel it.`,
        jobRow(record),
        true,
      )
    // Its process groups, a verify job's over a hundred, are job inspect's to list.
    const { children: _children, ...summary } = summarizeJob(ctx.ws, record)
    const job = (input.details ? null : passedBrief(summary)) ?? summary
    return input.logs ? { job, logs: jobLogs(record, false) } : job
  },
})
define({
  name: 'job cancel',
  description:
    'Cancel a queued or running job and stop the processes it started, without signalling a host that runs it in-process, such as the MCP server. Returns the job, summarised as job inspect shows it, once it settles, or still running after the wait.',
  schema: z
    .object({
      id: jobId,
      wait: z.coerce
        .number()
        .nonnegative()
        .default(10)
        .describe(
          'Seconds to wait for the job to settle before stopping its process groups directly. Default 10.',
        ),
    })
    .strict(),
  positional: ['id'],
  handler: async (ctx, input) =>
    summarizeJob(ctx.ws, await cancelJob(ctx.ws, input.id, input.wait * 1000)),
})
define({
  name: 'job prune',
  description:
    'Remove this checkout’s old jobs and evidence copies, as merge does once a branch lands: past jobs.keep of an operation, adopted jobs past jobs.adoptedDays (default 14), then the oldest until the job store fits jobs.maxGB (default 8); and copies under .tmp/evidence/ unchanged for jobs.evidenceDays (default 14). Running and evidence-pinned jobs, and this checkout’s newest of each operation, always stay. Returns each removed job (id, operation, finishedAt, bytes) and copy (path, bytes), the GB freed and what the store keeps. Use it when doctor warns of low disk; --dry-run first lists what would go without removing it.',
  schema: z
    .object({
      dryRun: z
        .boolean()
        .default(false)
        .describe('List what would be removed, removing nothing. Default false: remove it.'),
    })
    .strict(),
  handler: (ctx, input) => pruneStore(ctx.ws, input.dryRun),
})
