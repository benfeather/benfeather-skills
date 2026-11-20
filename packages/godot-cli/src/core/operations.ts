import { join } from 'node:path'

import {
  announceJob,
  asToolError,
  inCommitHook,
  ToolError,
  type Workspace,
  listJobs,
  parseSlotWait,
  slotWaitVariable,
  type Job,
  type Result,
} from 'dev-runtime'
import { z } from 'zod'

import { workspace } from './context.ts'
import { assertRoom, withMemoryNote, type RoomNeeds } from './engine-limits.ts'
import { assertBun, devEnvironment } from './environment.ts'
import { loadExtensions } from './extensions.ts'
import { startJob } from './jobs.ts'
import { claim, leaseHandover, type HeldLease } from './locks.ts'
import { aliases, defineAlias, deprecationNotice, withNameHint } from './operation-names.ts'

// Project extensions define operations with the toolkit's own zod, whatever they install.
export { z } from 'zod'

export interface Context {
  readonly ws: Workspace
  readonly signal: AbortSignal
  readonly env: Readonly<Record<string, string | undefined>>
  readonly job?: Job
  /**
   * The checkout lease an exclusive operation holds, which a run waiting for the GPU sets down
   * (withGpuTurn).
   */
  readonly checkout?: HeldLease
}
/** The context's job, for an operation defined with `job: true`; fails when it runs without one. */
export function jobOf(ctx: Readonly<Pick<Context, 'job'>>): Job {
  if (ctx.job === undefined) throw new ToolError('INTERNAL_ERROR', 'This operation requires a job.')
  return ctx.job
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

/** What holds for every operation's call, which godot-dev help's header and catalog state. */
export const callContract = `Exit status: 0 when the operation succeeded, 1 when it failed, 2 when the command line was invalid (an unknown flag fails before anything runs). --json prints one result, {version, ok, operation, jobId, data, error}, its error null or {code, message, details, retryable}. An exclusive operation (one at a time per checkout) waits ${defaultLeaseWaitMs / 1000} s for the checkout lease, or as long as its wait input says, then fails RESOURCE_BUSY naming the holder; waiters take the lease in the order they asked (a file each in .tmp/godot-dev/locks/workspace.queue/), and a job started with job start waits its turn however long. Each acquisition gets that wait afresh: the checkout lease, then the machine's GPU lease for a run drawn on the card (which sets the checkout lease down while it waits for the GPU, so the checkout's commits, formatting and gate run meanwhile, and takes it back ahead of the checkout's queue once the GPU is its own; a launch handed its parent's checkout lease never sets it down: it inherits the parent's GPU lease, or fails GPU_NOT_INHERITED), then each engine launch's slots of the repository's engine pool, each saying who holds it each minute and when they change, then failing RESOURCE_BUSY naming them. GODOT_DEV_SLOT_WAIT (seconds, or Infinity) sets the GPU and engine slot waits for a command and those it starts, never the checkout lease's; a blank or invalid value is ignored. The repo MCP server's godot-dev://workspace resource gives the bound workspace, its profile and its doctor report.`

/** An operation's definition, as `define` takes it. */
export type Definition<S extends z.ZodRawShape> = Readonly<{
  name: string
  /**
   * Its old names, each still routed to it with a deprecation notice on stderr and hidden from the
   * operation list; an operation defined under one of them (a project's) wins over the alias.
   */
  aliases?: readonly string[]
  description: string
  schema: z.ZodObject<S>
  positional?: readonly string[]
  job?: boolean
  exclusive?: boolean
  /**
   * How long to wait for another operation's checkout lease, and each engine launch for its slots,
   * before failing with their holders: a fixed time, or one the input gives (its `wait` field).
   * Default 90 s, inside the Bash tool's 120 s.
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
   * A finished job's verdicts on one line (each run or step, failures first, and how many passed),
   * which job inspect and job wait show; null when the result holds none.
   */
  tally?: (result: Result) => string | null
}>

export function define<S extends z.ZodRawShape>(options: Definition<S>): void {
  if (operations.has(options.name)) throw new Error(`Duplicate operation ${options.name}`)
  for (const alias of options.aliases ?? []) defineAlias(alias, options.name)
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

/**
 * `define` as a project's extension imports it from 'godot-dev': its job-backed operation is
 * exclusive unless it says `exclusive: false`, so job start queues it for the checkout lease as it
 * does the built-in ones, and the engine runs it starts take the lease it holds.
 */
export function defineProjectOperation<S extends z.ZodRawShape>(options: Definition<S>): void {
  define({ ...options, exclusive: options.exclusive ?? options.job === true })
}

/** An operation's name in lease messages: under the commit hook, they hold up the commit. */
const leaseHolderName = (name: string) => (inCommitHook() ? `git commit's gate (${name})` : name)

/** The operation `name` is a deprecated alias of, saying so on stderr; none when it is no alias. */
function aliased(name: string): Operation | undefined {
  const target = aliases.get(name)
  const operation = target === undefined ? undefined : operations.get(target)
  if (operation) console.error(deprecationNotice(name, operation.name))
  return operation
}

/**
 * `error` with a hint naming the other operations whose names end in the same word as `name`, when
 * it is an argument error: `godot-dev sweep` meant for a project's `animation sweep`.
 */
export const withOperationHint = (error: unknown, name: string): unknown =>
  withNameHint(error, name, operations.keys())

/** The operation `name` (or its deprecated alias) names and its parsed input, or why there is none. */
function resolveOperation(
  name: string,
  input: unknown,
): { operation: Operation; data: unknown; inspectOnly: boolean } {
  const operation = operations.get(name) ?? aliased(name)
  if (!operation)
    throw new ToolError('UNKNOWN_OPERATION', `No operation ${name}. Use godot-dev help.`)
  const parsed = operation.schema.safeParse(input)
  if (!parsed.success)
    throw withOperationHint(
      new ToolError(
        'INVALID_ARGUMENT',
        'Arguments do not match the operation schema.',
        parsed.error.issues,
      ),
      operation.name,
    )
  return { operation, data: parsed.data, inspectOnly: operation.inspectOnly(parsed.data) }
}

function claimCheckout(
  ws: Workspace,
  name: string,
  signal: AbortSignal,
  waitMs: number,
): Promise<HeldLease> {
  // Recover interrupted owners and their child groups before reusing resources.
  listJobs(ws)
  return claim(join(ws.state, 'locks/workspace'), leaseHolderName(name), signal, waitMs)
}

/**
 * The job's record, written before it waits for the checkout lease, so job start returns its ID at
 * once and job list, job wait and job cancel find it while it is queued.
 */
function recordJob(ws: Workspace, name: string, data: unknown, queued: boolean): Job {
  const job = startJob(ws, name, data, queued)
  announceJob(job)
  return job
}

/**
 * Waits up to `waitMs` for the checkout lease when the operation needs it; a queued job's cancel
 * stops the wait.
 */
async function claimFor(
  ws: Workspace,
  name: string,
  operation: Operation,
  {
    waitMs,
    signal,
    job,
  }: Readonly<{
    waitMs: number
    signal: AbortSignal
    job: Job | undefined
  }>,
): Promise<HeldLease | undefined> {
  if (!operation.exclusive) return undefined
  const waiting = job ? AbortSignal.any([signal, job.signal]) : signal
  const held = await claimCheckout(ws, name, waiting, waitMs)
  job?.begin()
  return held
}

/**
 * The context an operation's handler runs in. Holding the checkout lease, it hands it to the
 * godot-dev commands it starts (an extension's inner engine run), which would otherwise wait on it.
 * Its engine launches, and those of the commands it starts, wait `waitMs` for their slots; a finite
 * wait yields to a valid one an outer command already set, and a blank or invalid one is replaced,
 * as a launch inside the job this records would otherwise read it as waiting however long.
 */
async function operationContext(
  ws: Workspace,
  signal: AbortSignal,
  job: Job | undefined,
  {
    dev,
    checkout,
    waitMs,
  }: Readonly<{ dev: boolean; checkout: HeldLease | undefined; waitMs: number }>,
): Promise<Context> {
  const env = dev ? await devEnvironment(ws) : process.env
  const outer = parseSlotWait(env[slotWaitVariable])
  const slotWait = String((Number.isFinite(waitMs) ? (outer ?? waitMs) : waitMs) / 1000)
  return {
    ws,
    signal,
    env: {
      ...env,
      [slotWaitVariable]: slotWait,
      ...(job ? { GODOT_DEV_JOB_DIR: job.directory } : {}),
      ...(checkout ? leaseHandover(join(ws.state, 'locks/workspace')) : {}),
    },
    ...(job ? { job } : {}),
    ...(checkout ? { checkout } : {}),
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
  options: Readonly<{ signal?: AbortSignal; inLine?: boolean }> = {},
): Promise<Result> {
  const signal = options.signal ?? new AbortController().signal
  const inLine = options.inLine ?? false
  let job: Job | undefined
  let checkout: HeldLease | undefined
  // The operation's own name once resolved, for a call by a deprecated alias.
  let own = name
  try {
    assertBun()
    const ws = workspace(cwd)
    await loadExtensions(ws)
    const { operation, data, inspectOnly } = resolveOperation(name, input)
    own = operation.name
    if (!inspectOnly) assertRoom(ws, operation.needs)
    if (operation.job && !inspectOnly) job = recordJob(ws, own, data, operation.exclusive)
    // A job that job start queued waits its turn however long that takes.
    const waitMs = inLine ? Number.POSITIVE_INFINITY : operation.leaseWaitMs(data)
    if (!inspectOnly) checkout = await claimFor(ws, own, operation, { waitMs, signal, job })
    const context = await operationContext(ws, signal, job, {
      dev: operation.dev && !inspectOnly,
      checkout,
      waitMs,
    })
    const output = await operation.handler(context, data)
    return settle(own, job, { data: output, error: null }, 'passed')
  } catch (error) {
    const { code, message, details, retryable } = asToolError(error, signal.aborted)
    const state = signal.aborted ? 'cancelled' : 'failed'
    return settle(own, job, { data: null, error: { code, message, details, retryable } }, state)
  } finally {
    checkout?.release()
  }
}
