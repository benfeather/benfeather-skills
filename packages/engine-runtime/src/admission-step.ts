// What every step of one admission shares: the run, its scope, where its pools are, and the
// request each of its pool grants starts from (its job, wait, signal and notices).

import type { AdmissionRecord } from './admission-record.ts'
import type { Scope } from './admission-scope.ts'
import type { Caller, Run } from './admission-types.ts'
import { jobVariable, runningJob } from './jobs.ts'
import { machineLimits } from './machine-config.ts'
import type { GrantRequest } from './pool-take.ts'
import type { PoolPlace } from './slot-pool.ts'
import { slotWaitMs } from './slot-wait-limit.ts'
import { stopSignal, waitLog } from './slots.ts'
import type { Workspace } from './workspace.ts'

/** One admission in progress, its pools sized by the machine's limits as its caller's environment sets them. */
export type AdmissionStep = Readonly<{
  ws: Workspace
  run: Run
  caller: Caller
  parent: AdmissionRecord | undefined
  place: PoolPlace
  /** Every grant's request but its pool, count and parent. */
  request: Omit<GrantRequest, 'pool' | 'count'>
}>

/**
 * The variable a person's launcher (a game's play script) sets to 1, so its runs never wait for
 * agents' grants: each pool admits them at once (pool-take.ts). The memory floor still holds.
 */
const playerVariable = 'ENGINE_RUNTIME_PLAYER'

/**
 * The admission of `run` in `scope`: its job (from the caller's environment), how long it waits
 * without its queue moving (the caller's, else ENGINE_RUNTIME_SLOT_WAIT, else however long in a job
 * and 90 s outside one), whether it is the player's (playerVariable), and what stops it (the run's own
 * signal, the caller's and the job's cancellation).
 * @param ws - The checkout the run belongs to.
 * @param run - The run.
 * @param scope - Its caller, and what encloses it.
 * @returns The admission step.
 */
export function admissionStep(ws: Workspace, run: Run, scope: Scope): AdmissionStep {
  const { caller, parent } = scope
  const jobDirectory = caller.env[jobVariable]
  const job = runningJob(jobDirectory)
  return {
    ws,
    run,
    caller,
    parent,
    place: { root: caller.machine.pools, limits: machineLimits(caller.env) },
    request: {
      operation: run.operation,
      parent: undefined,
      inClaim: parent?.memory !== undefined,
      player: caller.env[playerVariable] === '1',
      waitMs: slotWaitMs(caller.waitMs, caller.env, job),
      job,
      log: () => waitLog(job, jobDirectory),
      signal: stopSignal([run.signal, caller.signal], jobDirectory),
    },
  }
}
