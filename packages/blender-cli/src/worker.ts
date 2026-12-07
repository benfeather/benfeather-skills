// The detached job worker: `bun worker.ts REQUEST MARKER` makes the job, answers in the marker with
// its ID, runs the Blender command under the job, and records the result in the job.

import {
  announceJob,
  atomicJson,
  dedicateToJob,
  Job,
  jobVariable,
  markerVariable,
  ownEnv,
  readJson,
  slotWaitVariable,
  ToolError,
  type Result,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import { parseCommand } from './args.ts'
import { checkout } from './checkout.ts'
import { asResult, blenderRun, failureResult, runRequest } from './execute.ts'
import { pruneJobs, type JobRequest } from './jobs.ts'
import type { RunRequest } from './runs.ts'

/** The job this worker runs, which SIGTERM cancels. */
let current: Job | undefined

/**
 * The job `request` asks for, made in `ws`, and the run it makes.
 * @param ws - The checkout the job belongs to.
 * @param request - The job's command line and folder.
 * @returns The job and its run.
 */
function makeJob(ws: Workspace, request: Readonly<JobRequest>): { job: Job; run: RunRequest } {
  const command = parseCommand(request.argv[0], request.argv.slice(1))
  if (command.kind !== 'run' && command.kind !== 'check')
    throw new ToolError('INVALID_ARGUMENT', 'A job runs run or a check.')
  const run = runRequest(command, request.cwd, request.timeoutS)
  const job = new Job(
    ws,
    `blender-cli ${run.operation}`,
    { argv: request.argv },
    {
      prune: (previous) => {
        pruneJobs(ws, previous)
      },
    },
  )
  return { job, run }
}

/**
 * Runs the job `request` asks for, answering in `marker`; returns its result.
 * @param request - The job's command line and folder.
 * @param marker - The file the worker answers its job's ID in.
 * @returns The job's result.
 */
export async function runJob(request: Readonly<JobRequest>, marker: string): Promise<Result> {
  const ws = checkout(request.cwd)
  let made: { job: Job; run: RunRequest }
  try {
    made = makeJob(ws, request)
  } catch (error) {
    const failed = failureResult('job start', null, error, false)
    atomicJson(marker, failed)
    return failed
  }
  const { job, run } = made
  current = job
  announceJob(job)
  // Detached, the job waits its turn for the GPU lease, engine slots and memory however long, whatever
  // ENGINE_RUNTIME_SLOT_WAIT its caller had.
  const env = { ...ownEnv(), [jobVariable]: job.directory, [slotWaitVariable]: 'Infinity' }
  const session = { cwd: request.cwd, env, signal: job.signal }
  const result = await asResult(
    run.operation,
    job.record.id,
    () => blenderRun(session, ws, run, job.log('blender')),
    job.signal,
  )
  job.finish(result.ok ? 'passed' : 'failed', result)
  return result
}

if (import.meta.main) {
  const [request, marker] = process.argv.slice(2)
  if (request === undefined || marker === undefined)
    throw new Error('usage: worker.ts REQUEST MARKER')
  ownEnv()[markerVariable] = marker
  // This process runs the one job alone, so `job cancel` may SIGTERM it; the handler cancels it.
  dedicateToJob()
  const cancel = () => {
    current?.cancel()
  }
  process.on('SIGTERM', cancel)
  process.on('SIGINT', cancel)
  process.exitCode = (await runJob(readJson<JobRequest>(request), marker)).ok ? 0 : 1
}
