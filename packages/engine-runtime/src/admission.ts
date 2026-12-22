// Admission: everything an engine launch holds before its process starts, taken in one call and in
// one order: its turn on the GPU, the checkout lease (set down while it queues:
// admission-lease.ts), the memory floor's wait, an engine slot a process, and their memory claim. A
// launch nested in an admission (`inside`), or started as a process inside one
// (ENGINE_RUNTIME_ADMISSION), takes only what that one lacks. Every refusal names what was refused,
// who holds it and what to run instead.

import { grantAdmission, takeAll } from './admission-grant.ts'
import { rememberAdmission, scopeOf } from './admission-scope.ts'
import { admissionStep, type AdmissionStep } from './admission-step.ts'
import type { Admission, Run, StartedProcess } from './admission-types.ts'
import { checkRun } from './check-run.ts'

export type {
  Admission,
  Caller,
  Engine,
  Machine,
  Render,
  Run,
  StartedProcess,
} from './admission-types.ts'

/**
 * Whether a launch's result names the process its grants pass to.
 * @param value - The launch's result.
 * @returns Whether it names a started process.
 */
const isStarted = (value: unknown): value is StartedProcess =>
  typeof value === 'object' && value !== null && 'pid' in value && typeof value.pid === 'number'

/**
 * Runs `launch` holding everything `run` declares, in order: the GPU (render gpu; the whole lease
 * when timed), the checkout lease (the caller's, set down while it queues for the GPU and taken
 * back at the front), the memory floor's wait, an engine slot each of `run.engines`, and their
 * memory claim. With `run.readsWhenAdmitted` the lease stays down while it queues for its engines
 * too, and is held again when `launch` starts. What `run.inside` covers is not taken again. The
 * grants are released when `launch` settles, or for `holder: 'started'` pass to the process it
 * returns, held until that process exits.
 *
 * @param ws - The checkout whose engine slot pool the run takes. @param run - What the run starts
 *   and needs. @param launch - Starts the run, given its admission; its processes take `held.env`.
 * @returns What `launch` returns. @throws ToolError whose details are a Refusal: RESOURCE_BUSY,
 *   BUDGET_CONFLICT, GPU_NOT_INHERITED, GPU_NOT_EXCLUSIVE, LOW_MEMORY, MEMORY_FLOOR_UNREACHABLE or
 *   INVALID_ARGUMENT; or the reason of the run's signal, the caller's or the job's cancellation.
 */
export function admit<T extends StartedProcess>(
  ws: AdmissionStep['ws'],
  run: Run & Readonly<{ holder: 'started' }>,
  launch: (held: Admission) => Promise<T>,
): Promise<T>
export function admit<T>(
  ws: AdmissionStep['ws'],
  run: Run & Readonly<{ holder?: 'call' | undefined }>,
  launch: (held: Admission) => Promise<T>,
): Promise<T>
export async function admit<T>(
  ws: AdmissionStep['ws'],
  run: Run,
  launch: (held: Admission) => Promise<T>,
): Promise<T> {
  const scope = scopeOf(run.inside)
  checkRun(run, scope)
  const step = admissionStep(ws, run, scope)
  const given = grantAdmission(step, await takeAll(step))
  let held = true
  let passed = false
  rememberAdmission(given.admission, {
    caller: scope.caller,
    record: given.record,
    engines: run.engines,
    held: () => held,
  })
  try {
    const result = await launch(given.admission)
    if (run.holder === 'started' && isStarted(result)) {
      given.pass(result.pid)
      passed = true
    }
    return result
  } finally {
    held = false
    if (!passed) given.release()
  }
}
