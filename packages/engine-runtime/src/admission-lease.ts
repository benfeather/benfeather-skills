// The checkout lease's part in an admission. The machine's grants have one order: the GPU, the
// checkout lease, engine slots, engine memory. A run that reads the checkout only once admitted
// (Run.readsWhenAdmitted) also queues for its engines with the lease set down, then only tries the
// lease: found taken, it gives its engines back before it waits. So nothing ever waits for the
// checkout holding engines, which that checkout's holder may be waiting for.

import { takeEngines, type EngineGrants } from './admission-engines.ts'
import type { GpuTurn } from './admission-gpu.ts'
import type { AdmissionStep } from './admission-step.ts'
import type { CheckoutLease } from './admission-types.ts'
import { ToolError } from './tool-error.ts'

/** The refusals a run that tries for what is free now meets when it must wait instead. */
const busyCodes = new Set(['RESOURCE_BUSY', 'LOW_MEMORY'])

/**
 * What `attempt` gives, or nothing when what it asks for is taken.
 * @param attempt - Tries for a grant with no wait.
 * @returns Its result, or undefined.
 * @throws What `attempt` throws for any reason but a busy one.
 */
async function ifFree<T>(attempt: () => Promise<T>): Promise<T | undefined> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof ToolError && busyCodes.has(error.code)) return undefined
    throw error
  }
}

function giveBack(engines: EngineGrants): void {
  engines.memory?.release()
  engines.slots?.release()
}

/**
 * Waits for the caller's lease at the front of its line, holding the GPU at most.
 * @param step - The admission.
 * @param lease - The caller's lease.
 * @param gpu - The admission's turn on the GPU.
 * @returns Once the lease is held.
 */
const waitForLease = (step: AdmissionStep, lease: CheckoutLease, gpu: GpuTurn): Promise<void> =>
  lease.takeBack({
    signal: step.request.signal,
    ...(gpu.held === undefined ? {} : { meanwhile: 'the GPU it holds sits idle meanwhile' }),
  })

/**
 * Whether the lease was free, and so is held again; the engines are given back when it was not.
 * @param step - The admission.
 * @param lease - The caller's lease, set down.
 * @param engines - The engines' grants, held.
 * @returns Whether both are held.
 */
async function joinLease(
  step: AdmissionStep,
  lease: CheckoutLease,
  engines: EngineGrants,
): Promise<boolean> {
  const take = async (): Promise<true> => {
    await lease.takeBack({ signal: step.request.signal, waitMs: 0 })
    return true
  }
  let joined: true | undefined
  try {
    joined = await ifFree(take)
    return joined === true
  } finally {
    if (joined === undefined) giveBack(engines)
  }
}

/**
 * The engines' grants and the caller's lease held together, waiting for neither while holding the
 * other. A lease still held first tries for engines free now, so a run that need not queue never
 * lets its checkout go.
 * @param step - The admission.
 * @param lease - The caller's lease.
 * @param gpu - The admission's turn on the GPU, whose wait set the lease down.
 * @returns The engines' grants, the lease held.
 */
async function takeTogether(
  step: AdmissionStep,
  lease: CheckoutLease,
  gpu: GpuTurn,
): Promise<EngineGrants> {
  const atOnce = { ...step, request: { ...step.request, waitMs: 0 } }
  let isHeld = gpu.grant === undefined
  let waitedMs = 0
  for (;;) {
    if (isHeld) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each try follows the wait before it
      const free = await ifFree(() => takeEngines(atOnce))
      if (free !== undefined) return { ...free, waitedMs: waitedMs + free.waitedMs }
      lease.setDown()
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try follows the wait before it
    const engines = await takeEngines(step)
    waitedMs += engines.waitedMs
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try follows the wait before it
    if (await joinLease(step, lease, engines)) return { ...engines, waitedMs }
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try follows the wait before it
    await waitForLease(step, lease, gpu)
    isHeld = true
  }
}

/**
 * The engines' grants, with the caller's checkout lease held again if its GPU wait set it down. A
 * run that reads the checkout only once admitted leaves the lease down while it queues for them
 * too, except inside an engine's claim, where nothing waits.
 *
 * @throws ToolError as takeEngines does, or the lease's.
 * @param step - The admission.
 * @param gpu - Its turn on the GPU.
 * @returns The engines' grants.
 */
export async function takeEnginesUnderLease(
  step: AdmissionStep,
  gpu: GpuTurn,
): Promise<EngineGrants> {
  const lease = step.caller.checkout
  const { run, request } = step
  if (lease === undefined) return takeEngines(step)
  const queues = run.readsWhenAdmitted === true && run.engines.length > 0 && !request.inClaim
  if (queues) return takeTogether(step, lease, gpu)
  if (gpu.grant !== undefined) await waitForLease(step, lease, gpu)
  return takeEngines(step)
}
