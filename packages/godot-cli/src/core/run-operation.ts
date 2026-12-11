import {
  parseSlotWait,
  slotWaitVariable,
  type Workspace,
  ownEnv,
} from '@benfeather-skills/engine-runtime'

import type { HeldLease } from './checkout-lease.ts'
import { devEnvironment } from './dev-shell.ts'
import { withTurn } from './engine-admission.ts'
import { assertRoom } from './engine-limits.ts'
import { type Job } from './jobs.ts'
import type { Context, Operation } from './operations.ts'

/**
 * The context an operation's handler runs in, before its turn (runHandler). Its engine launches,
 * and those of the commands it starts, wait `waitMs` for their slots; a finite wait yields to a
 * valid one an outer command already set, and a blank or invalid one is replaced, as a launch
 * inside the job this records would otherwise read it as waiting however long.
 * @param ws - The checkout.
 * @param signal - Cancels it.
 * @param job - The job.
 * @param options - Its options.
 * @param options.dev - Whether it is a dev operation.
 * @param options.checkout - The checkout.
 * @param options.waitMs - The wait ms.
 * @returns The context an operation's handler runs in, before its turn.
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
  const env = dev ? await devEnvironment(ws) : ownEnv()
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
      ...(job ? { ENGINE_RUNTIME_JOB_DIR: job.directory } : {}),
    },
    ...(job ? { job } : {}),
    ...(checkout ? { checkout } : {}),
  }
}

/**
 * Runs `operation`'s handler in `ctx`: an exclusive one inside a turn holding its checkout lease,
 * so the godot-cli commands it starts (an extension's inner engine run) take the lease as handed
 * over rather than wait on it.
 * @param operation - The operation.
 * @param ctx - The operation's context.
 * @param data - The data.
 * @returns What it gives.
 */
function runHandler(operation: Operation, ctx: Context, data: unknown): Promise<unknown> {
  if (ctx.checkout === undefined) return operation.handler(ctx, data)
  return withTurn(ctx, { operation: operation.name }, (turn) => operation.handler(turn, data))
}

/**
 * Runs an operation with the selected workspace's environment and the source checkout's lease.
 * @param target - The target.
 * @param operation - The operation.
 * @param data - The data.
 * @param run - The run.
 * @returns What it gives.
 */
export async function runOperation(
  target: Workspace,
  operation: Operation,
  data: unknown,
  run: Readonly<{
    signal: AbortSignal
    job: Job | undefined
    checkout: HeldLease | undefined
    dev: boolean
    waitMs: number
    snapshot?: Context['snapshot']
  }>,
): Promise<unknown> {
  if (run.snapshot !== undefined) assertRoom(target, operation.needs)
  const context = await operationContext(target, run.signal, run.job, run)
  return runHandler(
    operation,
    { ...context, ...(run.snapshot ? { snapshot: run.snapshot } : {}) },
    data,
  )
}
