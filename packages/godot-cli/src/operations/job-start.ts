// job start: a job-backed operation run in a detached worker, its job ID returned at once.

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { z } from 'zod'

import { parseArguments } from '../core/command.ts'
import { atomicJson, readJson, ToolError, type Workspace } from '../core/context.ts'
import { listJobs, unsettled } from '../core/job-store.ts'
import { leaseHolder } from '../core/locks.ts'
import { define, operations, type Context, type Result } from '../core/operations.ts'

const startShape =
  'Give the operation\'s name, quoted, and its own command line after --: job start "scenario run" -- look_shots -- --skip-to night.'

/** The operation named by the leading words of `words`, longest first, and the words after it. */
function leadingOperation(words: readonly string[]): { name: string; rest: string[] } {
  const length = [...Array.from({ length: words.length }).keys()]
    .map((i) => words.length - i)
    .find((n) => operations.has(words.slice(0, n).join(' ')))
  if (length === undefined)
    throw new ToolError('INVALID_OPERATION', `No operation named. ${startShape}`)
  return { name: words.slice(0, length).join(' '), rest: words.slice(length) }
}

/**
 * The operation and input a detached request runs. The arguments after `--` are the operation's own
 * command line, parsed as `godot-dev <operation>` parses it and merged over `input`; with no
 * operation named, its leading words name it (a leading `godot-dev` is dropped), longest first.
 */
export function jobRequest(
  given: string | undefined,
  input: Readonly<Record<string, unknown>>,
  forward: readonly string[],
): { operation: string; input: Record<string, unknown> } {
  const { name, rest } =
    given === undefined
      ? leadingOperation(forward[0] === 'godot-dev' ? forward.slice(1) : forward)
      : { name: given, rest: [...forward] }
  const operation = operations.get(name)
  if (operation?.job !== true)
    throw new ToolError(
      'INVALID_OPERATION',
      `${operation ? `${name} runs no durable job` : `No operation ${name}`}; only operations with durable jobs can be detached. ${startShape}`,
    )
  const merged = rest.length > 0 ? { ...input, ...parseArguments(operation, rest) } : { ...input }
  const parsed = operation.schema.safeParse(merged)
  if (!parsed.success)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `The input does not match ${name}'s schema (godot-dev ${name} --schema): ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
        .join('; ')}. ${startShape}`,
      parsed.error.issues,
    )
  return { operation: name, input: merged }
}

/**
 * A queued or running job of this checkout that runs the same operation on the same input, which a
 * second start would only duplicate.
 */
export function sameJob(
  ws: Workspace,
  request: Readonly<{ operation: string; input: Readonly<Record<string, unknown>> }>,
): { jobId: string; state: string } | null {
  const data = JSON.stringify(operations.get(request.operation)?.schema.parse(request.input))
  const job = listJobs(ws).find(
    (j) => unsettled(j) && j.operation === request.operation && JSON.stringify(j.input) === data,
  )
  return job ? { jobId: job.id, state: job.state } : null
}

/** Writes the request a worker runs, and names the marker it answers in. */
function writeRequest(
  ws: Workspace,
  request: Readonly<{ operation: string; input: Readonly<Record<string, unknown>> }>,
): { path: string; marker: string } {
  const id = crypto.randomUUID()
  const directory = join(ws.state, 'requests')
  mkdirSync(directory, { recursive: true })
  const path = join(directory, `${id}.json`)
  atomicJson(path, request)
  return { path, marker: join(directory, `${id}.started.json`) }
}

/** What a worker's marker says: a running job's ID, or the result of a job that failed to start. */
export function startedJob(marker: string): { ok?: boolean; jobId?: string | null } {
  const started = readJson<{ ok?: boolean; jobId?: string | null; error?: Result['error'] }>(marker)
  const error = started.ok === false ? started.error : undefined
  if (error !== undefined && error !== null)
    throw new ToolError(error.code, error.message, {
      jobId: started.jobId,
      details: error.details,
    })
  return started
}

/** The worker's marker once it appears, or null when the worker exits or ten seconds pass. */
async function markerOf(
  marker: string,
  child: ChildProcess,
): Promise<{ ok?: boolean; jobId?: string | null } | null> {
  for (let i = 0; i < 100; i++) {
    if (existsSync(marker)) return startedJob(marker)
    if (child.exitCode !== null) return null
    await Bun.sleep(100)
  }
  return null
}

/**
 * Why a job has not started. An exclusive operation waits for the checkout lease before its job
 * exists (verify up to 10 minutes), so job list shows nothing yet: name what it waits behind.
 */
export function pendingError(ws: Workspace, request: string, child: ChildProcess): ToolError {
  const holder = child.exitCode === null ? leaseHolder(join(ws.state, 'locks/workspace')) : null
  return holder === null
    ? new ToolError(
        'JOB_START_PENDING',
        'Job startup did not return within 10 seconds; inspect jobs (job list) before retrying.',
        { request, pid: child.pid },
        true,
      )
    : new ToolError(
        'JOB_START_PENDING',
        `The job has not started within 10 seconds: it is waiting for the checkout lease, which ${holder}. It starts once that finishes, and job list shows it then; don't start a duplicate.`,
        { request, pid: child.pid, waitingBehind: holder },
        true,
      )
}

/** Starts the detached worker that runs the request. */
function spawnWorker(ctx: Context, request: string, marker: string): ChildProcess {
  const child = spawn(
    process.execPath,
    [resolve(import.meta.dirname, '../workers/job.ts'), request, marker],
    { cwd: ctx.ws.root, env: ctx.env, detached: true, stdio: 'ignore' },
  )
  child.unref()
  return child
}

define({
  name: 'job start',
  description:
    'Start a job-backed operation in a detached worker and return its job ID at once, its state queued while it waits for the checkout lease (job wait and job cancel take it then too). When this checkout already has a queued or running job of the same operation and input, it returns that job (alreadyStarted: true) instead of starting another, unless again is set. Use it for long runs (scenarios, verify), then job wait for the result (or job inspect to look in on it) instead of blocking on the run. Name the operation, quoted, and give its own command line after --, as you would to tools/dev: job start "scenario run" -- look_shots --out .tmp/shots -- --skip-to night (its first -- ends job start\'s arguments, a second is the operation\'s own). `job start -- godot-dev scenario run look_shots` works too. Or pass the operation\'s input as a JSON object: over MCP as input; on the CLI in an --input file, either job start\'s whole input, {"operation": "scenario run", "input": {"names": ["look_shots"]}}, or, with the operation named, its own input alone: job start "scenario run" --input FILE, FILE holding {"names": ["look_shots"]}. The input is checked against the operation\'s schema before the job starts.',
  schema: z
    .object({
      operation: z
        .string()
        .optional()
        .describe(
          'The operation to run, by its CLI name (for example "scenario run"); quote it on the CLI. Default: the leading words of forward.',
        ),
      input: z
        .record(z.string(), z.unknown())
        .default({})
        .describe(
          'The operation\'s own input as a JSON object, validated by its schema before the job starts, such as {"names": ["look_shots"]} for scenario run. On the CLI it goes in the --input file: {"operation": "scenario run", "input": {"names": ["look_shots"]}}, or the inner object alone with the operation named. Default {}.',
        ),
      forward: z
        .array(z.string())
        .default([])
        .describe(
          "The operation's own command-line arguments, given after --: positionals, flags and its own -- with game arguments, parsed as godot-dev <operation> parses them and merged over input. Without operation, they start with its name. Default none.",
        ),
      again: z
        .boolean()
        .default(false)
        .describe(
          'Start the job even when the same operation and input is already queued or running here. Default false: return that job instead.',
        ),
    })
    .strict(),
  positional: ['operation'],
  handler: async (ctx, given) => {
    const job = jobRequest(given.operation, given.input, given.forward)
    const same = given.again ? null : sameJob(ctx.ws, job)
    if (same !== null) return { version: 1, ...same, alreadyStarted: true }
    const request = writeRequest(ctx.ws, job)
    const child = spawnWorker(ctx, request.path, request.marker)
    const started = await markerOf(request.marker, child)
    if (started === null) throw pendingError(ctx.ws, request.path, child)
    return started
  },
})
