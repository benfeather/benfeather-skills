import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { z } from 'zod'

import { config } from './config.ts'
import {
  inCommitHook,
  localPath,
  atomicJson,
  ToolError,
  workspace,
  type Workspace,
} from './context.ts'
import { assertBun, devEnvironment } from './environment.ts'
import { listJobs } from './job-store.ts'
import { Job } from './jobs.ts'
import { lease } from './locks.ts'
import { assertRoom, withMemoryNote, type RoomNeeds } from './memory.ts'

// Project extensions define operations with the toolkit's own zod, whatever they install.
export { z } from 'zod'

export interface Context {
  readonly ws: Workspace
  readonly signal: AbortSignal
  readonly env: Readonly<Record<string, string | undefined>>
  readonly job?: Job
}
export interface Result {
  readonly version: 1
  readonly ok: boolean
  readonly operation: string | null
  readonly jobId: string | null
  readonly data: unknown
  readonly error: Readonly<{
    code: string
    message: string
    details: unknown
    retryable: boolean
  }> | null
}
export const resultSchema = z.object({
  version: z.literal(1),
  ok: z.boolean(),
  operation: z.string().nullable(),
  jobId: z.string().nullable(),
  data: z.unknown(),
  error: z
    .object({ code: z.string(), message: z.string(), details: z.unknown(), retryable: z.boolean() })
    .nullable(),
})

export interface Operation {
  readonly name: string
  readonly description: string
  readonly schema: z.ZodObject
  readonly positional: readonly string[]
  readonly job: boolean
  readonly exclusive: boolean
  readonly leaseWaitMs: (input: unknown) => number
  readonly dev: boolean
  readonly needs: RoomNeeds
  readonly inspectOnly: (input: unknown) => boolean
  readonly handler: (context: Context, input: unknown) => Promise<unknown>
  readonly text?: (data: unknown) => string
  readonly tally?: (result: Result) => string | null
}
export const operations = new Map<string, Operation>()

/**
 * How long an exclusive operation waits for the checkout lease unless it says otherwise: long
 * enough to ride out another check or an import, short enough that a CLI call waiting behind a long
 * scenario fails with its owner's name inside the Bash tool's 120 s default.
 */
const defaultLeaseWaitMs = 90_000

/** What holds for every operation's call, which tools/dev help's header and catalog state. */
export const callContract = `Exit status: 0 when the operation succeeded, 1 when it failed, 2 when the command line was invalid (an unknown flag fails before anything runs). --json prints one result, {version, ok, operation, jobId, data, error}, its error null or {code, message, details, retryable}. An exclusive operation (one at a time per checkout) waits ${defaultLeaseWaitMs / 1000} s for the checkout lease, or as long as its wait input says, then fails RESOURCE_BUSY naming the holder; waiters take the lease in the order they asked (a file each in .tmp/godot-dev/locks/workspace.queue/), and a job started with job start waits its turn however long. The repo MCP server's godot-dev://workspace resource gives the bound workspace, its profile and its doctor report.`

export function define<S extends z.ZodRawShape>(
  options: Readonly<{
    name: string
    description: string
    schema: z.ZodObject<S>
    positional?: readonly string[]
    job?: boolean
    exclusive?: boolean
    /**
     * How long to wait for another operation's checkout lease before failing with its owner: a
     * fixed time, or one the input gives (its `wait` field). Default 90 s, inside the Bash tool's
     * 120 s.
     */
    leaseWaitMs?: number | ((input: z.output<z.ZodObject<S>>) => number)
    dev?: boolean
    /** What its job needs free before it starts: room on the disk, memory for Godot. */
    needs?: RoomNeeds
    inspectOnly?: (input: z.output<z.ZodObject<S>>) => boolean
    handler: (context: Context, input: z.output<z.ZodObject<S>>) => unknown
    /** Renders a successful result as plain text; the generic renderer applies otherwise. */
    text?: (data: unknown) => string
    /**
     * A finished job's verdicts on one line (each run or step, failures first, and how many
     * passed), which job inspect and job wait show; null when the result holds none.
     */
    tally?: (result: Result) => string | null
  }>,
): void {
  if (operations.has(options.name)) throw new Error(`Duplicate operation ${options.name}`)
  operations.set(options.name, {
    name: options.name,
    description: withMemoryNote(options.description, options.needs),
    schema: options.schema,
    positional: options.positional ?? [],
    job: options.job ?? false,
    exclusive: options.exclusive ?? false,
    leaseWaitMs: (input) => {
      const wait = options.leaseWaitMs ?? defaultLeaseWaitMs
      return typeof wait === 'number' ? wait : wait(options.schema.parse(input))
    },
    dev: options.dev ?? false,
    needs: options.needs ?? {},
    inspectOnly: (input) => options.inspectOnly?.(options.schema.parse(input)) ?? false,
    handler: async (context, input) => await options.handler(context, options.schema.parse(input)),
    ...(options.text ? { text: options.text } : {}),
    ...(options.tally ? { tally: options.tally } : {}),
  })
}

const loadedExtensions = new Map<string, Promise<unknown>>()
export async function loadExtensions(ws: Workspace): Promise<void> {
  for (const file of config(ws).extensions) {
    const path = localPath(ws, file, true)
    let pending = loadedExtensions.get(path)
    if (!pending) {
      pending = import(pathToFileURL(path).href)
      loadedExtensions.set(path, pending)
    }
    await pending
  }
}

/** An operation's name in lease messages: under the commit hook, they hold up the commit. */
const leaseHolderName = (name: string) => (inCommitHook() ? `git commit's gate (${name})` : name)

function operationError(error: unknown, signal: AbortSignal): ToolError {
  return error instanceof ToolError
    ? error
    : new ToolError(
        signal.aborted ? 'CANCELLED' : 'INTERNAL_ERROR',
        error instanceof Error ? error.message : String(error),
      )
}

/** The operation `name` and its parsed input, or why there is none. */
function resolveOperation(
  name: string,
  input: unknown,
): { operation: Operation; data: unknown; inspectOnly: boolean } {
  const operation = operations.get(name)
  if (!operation)
    throw new ToolError('UNKNOWN_OPERATION', `No operation ${name}. Use godot-dev help.`)
  const parsed = operation.schema.safeParse(input)
  if (!parsed.success)
    throw new ToolError(
      'INVALID_ARGUMENT',
      'Arguments do not match the operation schema.',
      parsed.error.issues,
    )
  return { operation, data: parsed.data, inspectOnly: operation.inspectOnly(parsed.data) }
}

function claimCheckout(
  ws: Workspace,
  name: string,
  signal: AbortSignal,
  waitMs: number,
): Promise<() => void> {
  // Recover interrupted owners and their child groups before reusing resources.
  listJobs(ws)
  return lease(join(ws.state, 'locks/workspace'), leaseHolderName(name), signal, waitMs)
}

/**
 * The job's record, written before it waits for the checkout lease, so job start returns its ID at
 * once and job list, job wait and job cancel find it while it is queued.
 */
function startJob(ws: Workspace, name: string, data: unknown, queued: boolean): Job {
  const job = new Job(ws, name, data, queued)
  const marker = process.env['GODOT_DEV_JOB_MARKER']
  if (marker !== undefined && marker !== '')
    atomicJson(marker, { version: 1, jobId: job.record.id, state: job.record.state })
  return job
}

/**
 * Waits for the checkout lease when the operation needs it; a queued job's cancel stops the wait. A
 * job that job start queued waits its turn however long that takes.
 */
async function claimFor(
  ws: Workspace,
  name: string,
  operation: Operation,
  { data, inLine }: Readonly<{ data: unknown; inLine: boolean }>,
  signal: AbortSignal,
  job: Job | undefined,
): Promise<(() => void) | undefined> {
  if (!operation.exclusive) return undefined
  const waiting = job ? AbortSignal.any([signal, job.signal]) : signal
  const waitMs = inLine ? Number.POSITIVE_INFINITY : operation.leaseWaitMs(data)
  const release = await claimCheckout(ws, name, waiting, waitMs)
  job?.begin()
  return release
}

async function operationContext(
  ws: Workspace,
  signal: AbortSignal,
  job: Job | undefined,
  dev: boolean,
): Promise<Context> {
  const env = dev ? await devEnvironment(ws) : process.env
  return {
    ws,
    signal,
    env: { ...env, ...(job ? { GODOT_DEV_JOB_DIR: job.directory } : {}) },
    ...(job ? { job } : {}),
  }
}

/** The result of `name`, recorded in its job when it ran as one. */
function settle(
  name: string,
  job: Job | undefined,
  outcome: Readonly<Pick<Result, 'data' | 'error'>>,
  state: 'passed' | 'failed' | 'cancelled',
): Result {
  const result: Result = {
    version: 1,
    ok: outcome.error === null,
    operation: name,
    jobId: job?.record.id ?? null,
    ...outcome,
  }
  job?.finish(state, result)
  return result
}

export async function execute(
  name: string,
  input: unknown,
  cwd = process.cwd(),
  signal = new AbortController().signal,
  inLine = false,
): Promise<Result> {
  let job: Job | undefined
  let release: (() => void) | undefined
  try {
    assertBun()
    const ws = workspace(cwd)
    await loadExtensions(ws)
    const { operation, data, inspectOnly } = resolveOperation(name, input)
    if (!inspectOnly) assertRoom(ws, operation.needs)
    if (operation.job && !inspectOnly) job = startJob(ws, name, data, operation.exclusive)
    if (!inspectOnly) release = await claimFor(ws, name, operation, { data, inLine }, signal, job)
    const context = await operationContext(ws, signal, job, operation.dev && !inspectOnly)
    const output = await operation.handler(context, data)
    return settle(name, job, { data: output, error: null }, 'passed')
  } catch (error) {
    const { code, message, details, retryable } = operationError(error, signal)
    const state = signal.aborted ? 'cancelled' : 'failed'
    return settle(name, job, { data: null, error: { code, message, details, retryable } }, state)
  } finally {
    release?.()
  }
}
