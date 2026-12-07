// An admission's turn on the GPU, its first grant: inherited from the admission it runs inside,
// or waited for with the caller's checkout lease set down, then the lease taken back at the front
// of the checkout's line. A run inside an admission holding engine slots, a memory claim or a
// checkout lease its caller cannot set down (one a parent process handed it), but not the GPU, may
// not wait for it: its wait would hold what the GPU's holder may be waiting on.

import type { AdmissionRecord } from './admission-record.ts'
import type { AdmissionStep } from './admission-step.ts'
import { gpuPool, gpuSize, gpuSlotsVariable, timedSize, type GpuSize } from './gpu-pool.ts'
import { takeGrant, type PoolGrant } from './pool-take.ts'
import { refusalError, type Holder } from './refusal.ts'

/** The GPU an admission holds: its grant's token and whether it has the card alone. */
export type GpuHeld = NonNullable<AdmissionRecord['gpu']>

/** The GPU step's outcome: what the admission holds of the GPU, and the grant it took, if any. */
export type GpuTurn = Readonly<{ held: GpuHeld | undefined; grant: PoolGrant | undefined }>

/**
 * The enclosing admission's holder, as a refusal names it.
 * @param record - The enclosing admission's record.
 * @returns Its holder.
 */
const holderOfRecord = (record: AdmissionRecord): Holder => ({
  operation: record.operation,
  pid: record.pid,
  job: record.job,
  checkout: record.checkout,
  since: record.since,
})

/**
 * The GPU lease's size: GODOT_DEV_GPU_SLOTS, else the card's memory, read only when needed.
 * @param step - The admission, whose caller sets the size or reads the card.
 * @returns The size and its source.
 */
async function leaseSize(step: AdmissionStep): Promise<GpuSize> {
  const { env, machine } = step.caller
  const forced = env[gpuSlotsVariable]
  if (forced !== undefined && forced !== '') return gpuSize(env)
  const card = await machine.card()
  return gpuSize(env, () => card.memoryBytes)
}

/**
 * The refusal of a timed run inside an admission that shares the card.
 * @param step - The timed run's admission.
 * @param parent - The admission it runs inside.
 * @returns GPU_NOT_EXCLUSIVE.
 */
function notExclusive(step: AdmissionStep, parent: AdmissionRecord) {
  const instead = `Admit the enclosing run (${parent.operation}) timed, so it takes the whole GPU lease and hands it down, or run ${step.run.operation} on its own, outside it.`
  return refusalError(
    'GPU_NOT_EXCLUSIVE',
    `${step.run.operation} times frames, but runs inside ${parent.operation}, whose GPU grant shares the card with other drawn runs, so its timings would count their drawing. ${instead}`,
    { refused: 'the GPU to itself', heldBy: [holderOfRecord(parent)], instead },
  )
}

/**
 * The refusal of a GPU wait inside an admission that holds other grants but not the GPU.
 * @param step - The GPU run's admission.
 * @param parent - The admission it runs inside.
 * @returns GPU_NOT_INHERITED.
 */
function notInherited(step: AdmissionStep, parent: AdmissionRecord) {
  const instead = `Admit the enclosing run (${parent.operation}) with render gpu (render run --mode gpu, network run --mode gpu, blender-dev run --gpu, or an extension operation's --mode gpu), which takes the GPU before the rest and hands it down, or run ${step.run.operation} on its own, outside it.`
  return refusalError(
    'GPU_NOT_INHERITED',
    `${step.run.operation} draws on the GPU inside ${parent.operation}, which holds engine slots, engine memory or the checkout lease but not the GPU lease, so its wait for the GPU would hold them, which the GPU's holder may be waiting on. ${instead}`,
    { refused: 'the GPU', heldBy: [holderOfRecord(parent)], instead },
  )
}

/**
 * Whether an enclosing admission holds anything the GPU's holder may wait on that a wait for the
 * GPU would keep: its checkout lease counts only when the caller cannot set it down meanwhile.
 * @param step - The GPU run's admission.
 * @param parent - The admission it runs inside.
 * @returns Whether a wait for the GPU there could deadlock.
 */
const holdsBelowGpu = (step: AdmissionStep, parent: AdmissionRecord): boolean =>
  parent.slots !== undefined ||
  parent.memory !== undefined ||
  (parent.lease && step.caller.checkout === undefined)

/**
 * The GPU for a run that draws on it: the enclosing admission's grant, or its own, the whole lease
 * when it is timed, queued for with the caller's checkout lease set down, which is taken back
 * before the next grant. Nothing for a run that does not draw on the card.
 *
 * @throws ToolError GPU_NOT_EXCLUSIVE, GPU_NOT_INHERITED, or the lease's RESOURCE_BUSY.
 * @param step - The admission.
 * @returns The GPU's grant and how long it waited, or none.
 */
export async function takeGpu(step: AdmissionStep): Promise<GpuTurn> {
  const { run, parent } = step
  if (run.render !== 'gpu') return { held: undefined, grant: undefined }
  const timed = run.timed === true
  if (parent?.gpu !== undefined) {
    if (timed && !parent.gpu.timed) throw notExclusive(step, parent)
    return { held: parent.gpu, grant: undefined }
  }
  if (parent !== undefined && holdsBelowGpu(step, parent)) throw notInherited(step, parent)
  const sized = await leaseSize(step)
  const pool = gpuPool(timed ? timedSize(sized) : sized, step.place.root)
  const lease = step.caller.checkout
  lease?.setDown()
  const grant = await takeGrant(step.ws, { ...step.request, pool, count: timed ? pool.size : 1 })
  try {
    await lease?.takeBack({
      signal: step.request.signal,
      meanwhile: 'the GPU it holds sits idle meanwhile',
    })
  } catch (error) {
    grant.release()
    throw error
  }
  return { held: { token: grant.token, timed }, grant }
}
