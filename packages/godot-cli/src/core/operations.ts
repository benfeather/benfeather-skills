import {
  type Admission,
  announceJob,
  asToolError,
  ToolError,
  type Workspace,
  parseSlotWait,
  slotWaitVariable,
  type Job,
  type Result,
} from 'dev-runtime'
import { z } from 'zod'

import { claimFor, type HeldLease } from './checkout-lease.ts'
import { workspace } from './context.ts'
import { withTurn } from './engine-admission.ts'
import { assertRoom, withMemoryNote, type RoomNeeds } from './engine-limits.ts'
import { assertBun, devEnvironment } from './environment.ts'
import { loadExtensions } from './extensions.ts'
import { startJob } from './jobs.ts'
import { defineAlias, resolveCall, withNameHint } from './operation-names.ts'

// Project extensions define operations with the toolkit's own zod, whatever they install.
export { z } from 'zod'

export interface Context {
  readonly ws: Workspace
  readonly signal: AbortSignal
  readonly env: Readonly<Record<string, string | undefined>>
  readonly job?: Job
  /**
   * The checkout lease an exclusive operation holds, which a run waiting for the GPU sets down
   * (withTurn).
   */
  readonly checkout?: HeldLease
  /**
   * The admission the handler runs inside: an exclusive operation's turn holding its checkout
   * lease, or a turn or launch it started; its launches nest in it (insideOf). None for a root
   * context.
   */
  readonly admission?: Admission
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
  readonly readsMarkdown: boolean
  readonly inspectOnly: (input: unknown) => boolean
  readonly shortcut?: (ws: Workspace, input: unknown) => unknown
  readonly handler: (context: Context, input: unknown) => Promise<unknown>
  readonly text?: (data: unknown) => string
}
export const operations = new Map<string, Operation>()

/**
 * How long an exclusive operation waits for the checkout lease unless it says otherwise: long
 * enough to ride out another check or an import, short enough that a CLI call waiting behind a long
 * scenario fails with its owner's name inside the Bash tool's 120 s default.
 */
const defaultLeaseWaitMs = 90_000

/** What holds for every operation's call, which godot-dev help's header and catalog state. */
export const callContract = `Exit status: 0 when the operation succeeded, 1 when it failed, 2 when the command line was invalid (an unknown flag fails before anything runs). --json prints one result, {version, ok, operation, jobId, data, error}, its error null or {code, message, details, retryable}. An exclusive operation (one at a time per checkout) waits ${defaultLeaseWaitMs / 1000} s for the checkout lease, or as long as its wait input says, then fails RESOURCE_BUSY naming the holder; waiters take the lease in the order they asked (a file each in .tmp/godot-dev/locks/workspace.queue/), and a job started with job start waits its turn however long. Each acquisition gets that wait afresh: the checkout lease, then the machine's GPU lease for a run drawn on the card (which sets the checkout lease down while it waits for the GPU, so the checkout's commits, formatting and gate run meanwhile, and takes it back ahead of the checkout's queue once the GPU is its own, failing RESOURCE_BUSY naming the holder should that take 30 minutes; a launch inside a command holding the GPU lease inherits it, and one that would wait for the GPU inside a command holding a Godot slot or a handed-down checkout lease fails GPU_NOT_INHERITED at once, as the GPU's holder may be waiting on that), then each engine launch's slots of the repository's engine pool and its claim of the machine's engine memory, each saying who holds it each minute and when they change, then failing RESOURCE_BUSY naming them; a launch inside another command's admission takes what that command holds, and what it lacks only when free, failing RESOURCE_BUSY at once otherwise. Every refusal's details name what was refused (refused), who holds it (heldBy) and what to run instead (instead). GODOT_DEV_SLOT_WAIT (seconds, or Infinity) sets the GPU and engine slot waits for a command and those it starts, never the checkout lease's; a blank or invalid value is ignored. The repo MCP server's godot-dev://workspace resource gives the bound workspace, its profile and its doctor report.`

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
  /**
   * Whether its job's run could read a Markdown file; default true. Set false on one that runs only
   * the game (Godot reads no `.md`), so `evidence pin` keeps its job past a doc edited while it
   * ran.
   */
  readsMarkdown?: boolean
  inspectOnly?: (input: z.output<z.ZodObject<S>>) => boolean
  /**
   * Its result when the checkout and the input alone settle the call, or undefined to run it: asked
   * before anything a run needs is checked or taken (room on the disk and in memory, a job, the
   * checkout lease, the dev shell), and on the command line before the project's extensions load,
   * so it reads git and the input, never the project.
   */
  shortcut?: (ws: Workspace, input: z.output<z.ZodObject<S>>) => unknown
  handler: (context: Context, input: z.output<z.ZodObject<S>>) => unknown
  /** Renders a successful result as plain text; the generic renderer applies otherwise. */
  text?: (data: unknown) => string
}>

/** `shortcut` taking the input unparsed, as an operation holds it. */
const withParsedInput =
  <S extends z.ZodRawShape>(
    schema: z.ZodObject<S>,
    shortcut: NonNullable<Definition<S>['shortcut']>,
  ): NonNullable<Operation['shortcut']> =>
  (ws, input) =>
    shortcut(ws, schema.parse(input))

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
    readsMarkdown: options.readsMarkdown ?? true,
    inspectOnly: (input) => options.inspectOnly?.(options.schema.parse(input)) ?? false,
    handler: async (context, input) => await options.handler(context, options.schema.parse(input)),
    ...(options.text ? { text: options.text } : {}),
    ...(options.shortcut ? { shortcut: withParsedInput(options.schema, options.shortcut) } : {}),
  })
}

/**
 * `error` with a hint naming the other operations whose names end in the same word as `name`, when
 * it is an argument or unknown-operation error: `godot-dev sweep` meant for a project's `animation
 * sweep`. Call it only where the caller's name isn't the operation's own (an alias or an unknown
 * name), so a bad value under the right name doesn't read as a wrong name.
 */
export const withOperationHint = (error: unknown, name: string): unknown =>
  withNameHint(error, name, operations.keys())

/** The operation `name` (or its deprecated alias) names and its parsed input, or why there is none. */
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
 */
function recordJob(ws: Workspace, operation: Operation, data: unknown): Job {
  const job = startJob(ws, operation.name, data, {
    queued: operation.exclusive,
    readsMarkdown: operation.readsMarkdown,
  })
  announceJob(job)
  return job
}

/**
 * The context an operation's handler runs in, before its turn (runHandler). Its engine launches,
 * and those of the commands it starts, wait `waitMs` for their slots; a finite wait yields to a
 * valid one an outer command already set, and a blank or invalid one is replaced, as a launch
 * inside the job this records would otherwise read it as waiting however long.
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
    // A job's cancel, or its wrapper's end, stops every wait its handler makes (Job.refresh), as
    // does the checkout lease's loss.
    signal: AbortSignal.any([
      signal,
      ...(job ? [job.signal] : []),
      ...(checkout ? [checkout.lost] : []),
    ]),
    env: {
      ...env,
      [slotWaitVariable]: slotWait,
      ...(job ? { GODOT_DEV_JOB_DIR: job.directory } : {}),
    },
    ...(job ? { job } : {}),
    ...(checkout ? { checkout } : {}),
  }
}

/**
 * Runs `operation`'s handler in `ctx`: an exclusive one inside a turn holding its checkout lease,
 * so the godot-dev commands it starts (an extension's inner engine run, merge's refresh) take the
 * lease as handed over rather than wait on it.
 */
function runHandler(operation: Operation, ctx: Context, data: unknown): Promise<unknown> {
  if (ctx.checkout === undefined) return operation.handler(ctx, data)
  return withTurn(ctx, { operation: operation.name }, (turn) => operation.handler(turn, data))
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

/** What a run failed with: the loss of its lease (LEASE_LOST) when it lost it, else `error`. */
function failureOf(error: unknown, checkout: HeldLease | undefined): unknown {
  return checkout?.lost.aborted === true ? checkout.lost.reason : error
}

/** The result `operation`'s shortcut settles a call in `ws` with, or undefined when it has to run. */
export function shortcut(operation: Operation, input: unknown, ws: Workspace): Result | undefined {
  const data = operation.shortcut?.(ws, input)
  if (data === undefined) return undefined
  return settle(operation.name, undefined, { data, error: null }, 'passed')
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
    const settled = shortcut(operation, data, ws)
    if (settled !== undefined) return settled
    if (!inspectOnly) assertRoom(ws, operation.needs)
    if (operation.job && !inspectOnly) job = recordJob(ws, operation, data)
    // A job that job start queued waits its turn however long that takes.
    const waitMs = inLine ? Number.POSITIVE_INFINITY : operation.leaseWaitMs(data)
    if (!inspectOnly)
      checkout = await claimFor(ws, own, { exclusive: operation.exclusive, waitMs, signal, job })
    const context = await operationContext(ws, signal, job, {
      dev: operation.dev && !inspectOnly,
      checkout,
      waitMs,
    })
    const output = await runHandler(operation, context, data)
    checkout?.lost.throwIfAborted()
    return settle(own, job, { data: output, error: null }, 'passed')
  } catch (error) {
    const { code, message, details, retryable } = asToolError(
      failureOf(error, checkout),
      signal.aborted,
    )
    const state = signal.aborted ? 'cancelled' : 'failed'
    return settle(own, job, { data: null, error: { code, message, details, retryable } }, state)
  } finally {
    checkout?.release()
  }
}
