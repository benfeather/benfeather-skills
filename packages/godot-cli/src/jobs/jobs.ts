import {
  ToolError,
  inspectJob,
  listJobs,
  settledJob,
  unsettled,
  cancelJob,
  describeWait,
} from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { godotPool } from '../core/engine-limits.ts'
import { define } from '../core/operations.ts'
import { pruneStore } from './retention.ts'
import { fullJob, jobLogs, jobRow, passedBrief, summarizeJob } from './view.ts'

// Leave the shell time to start the CLI and print the result within a 10-minute foreground call.
const DEFAULT_WAIT_SECONDS = 540

const jobId = z
  .string()
  .describe(
    'The job ID: the jobId field of job start’s (or any job-backed tool’s) result, as job list or a `job:` line prints it. The parameter is named id, not jobId.',
  )

define({
  name: 'job list',
  description:
    'List this checkout’s jobs, newest first, one row each (id, operation, state, start and finish times, input with each list past 8 entries cut to a count and its first entries and each string past 200 characters cut, the error code of a failed one, and, for a running one queued for Godot slots, the GPU lease or the memory floor, waiting (how many slots, whether the GPU, the floor, and since when) and waitingFor (who holds them, by operation, job, checkout and pid)), marking those whose owner died as interrupted and reaping their copies. Use it to find a job ID or see what is still running; job inspect shows one in full.',
  schema: z.object({}).strict(),
  handler: (ctx) =>
    listJobs(ctx.ws).map((job) =>
      // Who a queued job waits on, so a long GPU or slot wait reads as queued, not stalled.
      unsettled(job) && job.waiting !== undefined
        ? Object.assign(jobRow(job), {
            waitingFor: describeWait(ctx.ws, godotPool(ctx.ws), job.waiting),
          })
        : jobRow(job),
    ),
})
define({
  name: 'job inspect',
  description:
    'Show one job’s record: state (a running job queued for Godot slots has waiting: how many and since when), then for a finished job whose result carries a verdict (scenario run, seed sweep, test, verify, merge, and a project operation that reports its cases through godot-cli/extension) its tally: the verdict’s line (how many of its cases passed, the failed ones named first, or nothing ran and why), input, provenance and result, with its lists summarised: artifacts (count, the 10 newest) and children, the process groups it started (count, how many run, the 8 running or newest, each command cut to its first and last 4 arguments). Each shown child job includes its ID and log paths. Digests are left out. Poll it to follow a running job or diagnose a failed one; --logs adds the tails of its 20 newest logs, --full returns the whole record.',
  schema: z
    .object({
      id: jobId,
      logs: z
        .boolean()
        .default(false)
        .describe(
          'Add the last 30 lines of the job’s 20 most recently written logs (every log with full), in the order the job opened them; every log stays whole in the job’s folder under .tmp/godot-cli/jobs/. Default false: the record only.',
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
  description: `Block until the requested job reaches a terminal state: passed, failed, cancelled, or interrupted when its owner dies. A pass whose result carries a verdict (scenario run, test, verify and the rest job inspect lists) returns its state, tally and timing. Other jobs, or details: true, return their state, full result and any tally, with process groups available in job inspect. Use it instead of polling job inspect in a sleep loop; godot-cli wait matches log lines instead. A terminal job is a successful wait even if the job failed. Read its state for the verdict. If the wait times out, it fails with JOB_WAIT_TIMEOUT and reports the job’s current state, slot wait if present, and the command to resume waiting. The default is ${DEFAULT_WAIT_SECONDS} s. In a shell tool, set the tool’s timeout above the wait timeout, or pass a shorter --timeout.`,
  schema: z
    .object({
      id: jobId,
      timeout: z.coerce
        .number()
        .positive()
        .default(DEFAULT_WAIT_SECONDS)
        .describe(
          `Seconds to wait for the job to settle before failing with JOB_WAIT_TIMEOUT. Default ${DEFAULT_WAIT_SECONDS}.`,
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
    if (unsettled(record)) {
      const retryCommand = `godot-cli job wait ${record.id}`
      const slotWait = record.waiting
        ? `, ${describeWait(ctx.ws, godotPool(ctx.ws), record.waiting)}`
        : ''
      throw new ToolError(
        'JOB_WAIT_TIMEOUT',
        `Timed out after ${input.timeout} s. Job ${record.id} (${record.operation}) is still ${record.state}${slotWait}. Run ${retryCommand} to keep waiting.`,
        { ...jobRow(record), timeoutSeconds: input.timeout, retryCommand },
        { retryable: true },
      )
    }
    // Its process groups, a verify job's over a hundred, are job inspect's to list.
    const { children: _children, ...summary } = summarizeJob(ctx.ws, record)
    const job = (input.details ? null : passedBrief(summary)) ?? summary
    return input.logs ? { job, logs: jobLogs(record, false) } : job
  },
})
define({
  name: 'job cancel',
  description:
    'Cancel a queued or running job and stop the processes it started, without signalling a host that runs it in-process, such as the MCP server. Returns the job, summarised as job inspect shows it, once it settles, or still running after the wait. A job whose processes run in a pid namespace this cancel cannot see (a sandbox, or a run escalated out of one) is neither marked stopped nor signalled: its result says unverified, and job cancel run again from that context stops it.',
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
  handler: async (ctx, input) => {
    const job = await cancelJob(ctx.ws, input.id, input.wait * 1000)
    const summary = summarizeJob(ctx.ws, job)
    return job.unverified === undefined ? summary : { ...summary, unverified: job.unverified }
  },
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
