import {
  type Admission,
  announceJob,
  asToolError,
  detailsObject,
  ToolError,
  type Workspace,
  type Result,
} from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { claimFor, type HeldLease } from './checkout-lease.ts'
import { assertRoom, withMemoryNote, type RoomNeeds } from './engine-limits.ts'
import { startJob, type Job } from './jobs.ts'
import { resolveCall, withNameHint } from './operation-names.ts'
import { operationWorkspace } from './operation-workspace.ts'
import { runOperation } from './run-operation.ts'
import { stagedExtensionScope } from './staged-extension-scope.ts'
import { withStagedGate } from './with-staged-gate.ts'

// Project extensions define operations with the toolkit's own zod, whatever they install.
export { z } from 'zod'

export interface Context {
  readonly ws: Workspace
  /**
   * What a staged gate's operations know of the tree they run on: the checkout it snapshots, the
   * git tree it checked out, the files whose content times vouch for their import records
   * (content-time.ts), and the call that keeps its import cache from being published.
   */
  readonly snapshot?: Readonly<{
    source: Workspace
    object: string
    /**
     * The whole-second time of each tree file that kept the last gate's, by path: its bytes are
     * those the cache's records were made against, so they stand without a hash while it keeps that
     * time.
     */
    vouched: ReadonlyMap<string, number>
    /**
     * Drops the tree's import cache when the gate ends rather than publishing it as the staged
     * cache: an import into it failed or was cut short, so a record of a file whose time the next
     * gate keeps may be of output Godot never finished.
     */
    dropCache: () => void
  }>
  readonly signal: AbortSignal
  readonly env: Readonly<Record<string, string | undefined>>
  readonly job?: Job
  /**
   * The checkout lease an exclusive operation holds, which a run waiting for the GPU,
   * or for a turn's engines, sets down (withTurn).
   */
  readonly checkout?: HeldLease
  /**
   * The admission the handler runs inside: an exclusive operation's turn holding its checkout
   * lease, or a turn or launch it started; its launches nest in it (insideOf). None for a root
   * context.
   */
  readonly admission?: Admission
}
/**
 * The context's job, for an operation defined with `job: true`; fails when it runs without one.
 * @param ctx - The operation's context.
 * @returns The context's job, for an operation defined with `job: true`.
 */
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
  readonly readsMarkdown: boolean
  readonly inspectOnly: (input: unknown) => boolean
  readonly handler: (context: Context, input: unknown) => Promise<unknown>
  readonly text?: (data: unknown) => string
}
export const operations = new Map<string, Operation>()

/**
 * The operations an extension can register during this invocation.
 * @returns The operations an extension can register during this invocation.
 */
export const operationRegistry = (): Map<string, Operation> =>
  stagedExtensionScope.getStore()?.operations ?? operations

/**
 * How long an exclusive operation waits for the checkout lease unless it says otherwise: long
 * enough to ride out another check or an import, short enough that a CLI call waiting behind a long
 * scenario fails with its owner's name inside the Bash tool's 120 s default.
 */
const defaultLeaseWaitMs = 90_000

/** What holds for every operation's call, which godot-cli help's header and catalog state. */
export const callContract = `Exit status: 0 when the operation succeeded, 1 when it failed, 2 when the command line was invalid (an unknown flag fails before anything runs). --json prints one result, {version, ok, operation, jobId, data, error}, its error null or {code, message, details, retryable}. An exclusive operation (one at a time per checkout) waits ${defaultLeaseWaitMs / 1000} s for the checkout lease, or as long as its wait input says, then fails RESOURCE_BUSY naming the holder; waiters take the lease in the order they asked (a file each in .tmp/godot-cli/locks/workspace.queue/), and a job started with job start waits its turn however long. Each acquisition gets that wait afresh: the checkout lease, then the machine's GPU lease for a run drawn on the card (which sets the checkout lease down while it waits for the GPU, as an engine run or a scene command does while it waits for its engine too, so the checkout's commits, formatting and gate run meanwhile, and takes it back ahead of the checkout's queue once its wait ends, failing RESOURCE_BUSY naming the holder should that take 30 minutes; a launch inside a command holding the GPU lease inherits it, and one that would wait for the GPU inside a command holding a Godot slot or a handed-down checkout lease fails GPU_NOT_INHERITED at once, as the GPU's holder may be waiting on that), then each engine launch's slots of the repository's engine pool and its claim of the machine's engine memory, each saying who holds it each minute and when they change; the GPU and slot waits keep their place while the queue ahead moves (up to 5 minutes in all, or the wait if longer), and fail RESOURCE_BUSY naming the holders once it stands still for the wait; a launch inside another command's admission takes what that command holds, and what it lacks only when free, failing RESOURCE_BUSY at once otherwise. Every refusal's details name what was refused (refused), who holds it (heldBy) and what to run instead (instead). ENGINE_RUNTIME_SLOT_WAIT (seconds, or Infinity) sets how long the GPU and engine slot waits go without their queue moving, for a command and those it starts, never the checkout lease's; a blank or invalid value is ignored. The repo MCP server's godot-cli://workspace resource gives the bound workspace, its profile and its doctor report.`

/** An operation's definition, as `define` takes it. */
export type Definition<S extends z.ZodRawShape, R = unknown> = Readonly<{
  name: string
  description: string
  schema: z.ZodObject<S>
  positional?: readonly string[]
  job?: boolean
  exclusive?: boolean
  /**
   * How long to wait for another operation's checkout lease, and each engine launch for its slots
   * without their queue moving, before failing with their holders: a fixed time, or one the input
   * gives (its `wait` field). Default 90 s, inside the Bash tool's 120 s.
   */
  leaseWaitMs?: number | ((input: z.output<z.ZodObject<S>>) => number)
  dev?: boolean
  /** What its job needs free before it starts: room on the disk, memory for Godot. */
  needs?: RoomNeeds
  /**
   * Whether its job's run could read a Markdown file; default true. Set false on one that runs only
   * the game (Godot reads no `.md`), so `evidence pin` keeps its job past a doc edited while it
   * ran.
   */
  readsMarkdown?: boolean
  inspectOnly?: (input: z.output<z.ZodObject<S>>) => boolean
  handler: (context: Context, input: z.output<z.ZodObject<S>>) => R | Promise<R>
  /** Renders a successful result's data, the handler's, as plain text; the generic renderer applies otherwise. */
  text?: (data: R) => string
}>

/**
 * Registers an operation under its name.
 *
 * @param options - The operation: its name, schema, handler and how it runs.
 */
export function define<S extends z.ZodRawShape, R>(options: Definition<S, R>): void {
  const { text } = options
  const registry = operationRegistry()
  if (registry.has(options.name)) throw new Error(`Duplicate operation ${options.name}`)
  registry.set(options.name, {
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
    readsMarkdown: options.readsMarkdown ?? true,
    inspectOnly: (input) => options.inspectOnly?.(options.schema.parse(input)) ?? false,
    handler: (context, input) =>
      Promise.try(() => options.handler(context, options.schema.parse(input))),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a result's data is the data its handler returned
    ...(text ? { text: (data: unknown) => text(data as R) } : {}),
  })
}

/**
 * `error` with a hint naming the other operations whose names end in the same word as `name`, when
 * it is an argument or unknown-operation error: `godot-cli sweep` meant for a project's `animation
 * sweep`. Call it only where the caller's name isn't the operation's own (an unknown name), so a
 * bad value under the right name doesn't read as a wrong name.
 * @param error - The error.
 * @param name - The name.
 * @returns What it gives.
 */
export const withOperationHint = (error: unknown, name: string): unknown =>
  withNameHint(error, name, operations.keys())

/**
 * The operation `name` names and its parsed input, or why there is none.
 * @param name - The name.
 * @param input - The input.
 * @returns The operation `name` names and its parsed input, or why there is none.
 */
function resolveOperation(
  name: string,
  input: unknown,
): { operation: Operation; data: unknown; inspectOnly: boolean } {
  const { operation, data } = resolveCall(operations, name, input)
  return { operation, data, inspectOnly: operation.inspectOnly(data) }
}

/**
 * The job's record, written before it waits for the checkout lease, so job start returns its ID at
 * once and job list, job wait and job cancel find it while it is queued.
 * @param ws - The checkout.
 * @param operation - The operation.
 * @param data - The data.
 * @param staged - Whether it is staged.
 * @returns The job's record, written before it waits for the checkout lease.
 */
function recordJob(ws: Workspace, operation: Operation, data: unknown, staged: boolean): Job {
  const job = startJob(ws, operation.name, data, {
    deferRetention: staged,
    queued: operation.exclusive,
    readsMarkdown: operation.readsMarkdown,
  })
  announceJob(job)
  return job
}

/**
 * Checks room and records the job before it waits for the operation's lease.
 * @param ws - The checkout.
 * @param resolved - The resolved.
 * @param staged - Whether it is staged.
 * @returns The job, or none.
 */
function prepareJob(
  ws: Workspace,
  resolved: Readonly<ReturnType<typeof resolveOperation>>,
  staged: boolean,
): Job | undefined {
  const { operation, data, inspectOnly } = resolved
  if (inspectOnly) return undefined
  if (!staged) assertRoom(ws, operation.needs)
  return operation.job ? recordJob(ws, operation, data, staged) : undefined
}

/**
 * The result of `name`, recorded in its job when it ran as one.
 * @param name - The name.
 * @param job - The job.
 * @param outcome - The outcome.
 * @param signal - Cancels it.
 * @returns The result of `name`, recorded in its job when it ran as one.
 */
function settle(
  name: string,
  job: Job | undefined,
  outcome: Readonly<Pick<Result, 'data' | 'error'>>,
  signal: AbortSignal,
): Result {
  const result: Result = {
    version: 1,
    ok: outcome.error === null,
    operation: name,
    jobId: job?.record.id ?? null,
    ...outcome,
  }
  const state = outcome.error === null ? 'passed' : signal.aborted ? 'cancelled' : 'failed'
  job?.finish(state, result, signal)
  return result
}

/**
 * What a run failed with: the loss of its lease (LEASE_LOST) when it lost it, else `error`. The
 * loss keeps the details of the error its handler threw (what a scenario run selected, say), over
 * the taker's fields where they share a name.
 * @param error - The error.
 * @param checkout - The checkout.
 * @returns What a run failed with.
 */
function failureOf(error: unknown, checkout: HeldLease | undefined): unknown {
  if (checkout?.lost.aborted !== true) return error
  const lost = asToolError(checkout.lost.reason, false)
  const kept = error instanceof ToolError ? detailsObject(error.details) : {}
  if (Object.keys(kept).length === 0) return lost
  return new ToolError(
    lost.code,
    lost.message,
    { ...detailsObject(lost.details), ...kept },
    { cause: error, retryable: lost.retryable },
  )
}

/**
 * Runs the operation `name` on `input` and gives its result; a failure is a result too.
 * @param name - The operation's name.
 * @param input - Its input, before its schema parses it.
 * @param at - The checkout it runs in, or a folder of it.
 * @param options - What cancels it, and whether it waits its turn however long (a queued job).
 * @returns The result.
 */
export async function execute(
  name: string,
  input: unknown,
  at: string | Workspace,
  options: Readonly<{ signal?: AbortSignal; inLine?: boolean }> = {},
): Promise<Result> {
  const signal = options.signal ?? new AbortController().signal
  const inLine = options.inLine ?? false
  let job: Job | undefined
  let checkout: HeldLease | undefined
  try {
    const { ws, staged } = await operationWorkspace(at, name, input)
    const resolved = resolveOperation(name, input)
    const { operation, data, inspectOnly } = resolved
    job = prepareJob(ws, resolved, staged)
    // A job that job start queued waits its turn however long that takes.
    const waitMs = inLine ? Number.POSITIVE_INFINITY : operation.leaseWaitMs(data)
    if (!inspectOnly)
      checkout = await claimFor(ws, name, { exclusive: operation.exclusive, waitMs, signal, job })
    const invoke = (target: Workspace, snapshot?: Context['snapshot']) =>
      runOperation(target, operation, data, {
        signal,
        job,
        checkout,
        waitMs,
        snapshot,
        dev: operation.dev && !inspectOnly,
      })
    const output = staged ? await withStagedGate(ws, job, invoke) : await invoke(ws)
    checkout?.lost.throwIfAborted()
    job?.refresh()
    job?.signal.throwIfAborted()
    signal.throwIfAborted()
    return settle(name, job, { data: output, error: null }, signal)
  } catch (error) {
    const { code, message, details, retryable } = asToolError(
      failureOf(error, checkout),
      signal.aborted || job?.signal.aborted === true,
    )
    return settle(name, job, { data: null, error: { code, message, details, retryable } }, signal)
  } finally {
    checkout?.release()
  }
}
