// An admission's grants taken in order and given to its launch: the record a process started
// inside it inherits, and the release or handover of everything it took.

import { randomUUID } from 'node:crypto'

import type { EngineGrants } from './admission-engines.ts'
import { takeGpu, type GpuTurn } from './admission-gpu.ts'
import { takeEnginesUnderLease } from './admission-lease.ts'
import {
  admissionVariable,
  reownAdmission,
  writeAdmission,
  type AdmissionRecord,
} from './admission-record.ts'
import type { AdmissionStep } from './admission-step.ts'
import type { Admission } from './admission-types.ts'
import type { PoolGrant } from './pool-take.ts'
import { processRecord } from './process-record.ts'
import { sayNote } from './slots.ts'

/** The grants an admission took, oldest first, and its waits and notes. */
export type Taken = Readonly<{ gpu: GpuTurn; engines: EngineGrants }>

/**
 * Every grant in order; each taken grant is given back should a later one fail.
 * @param step - The admission.
 * @returns Each grant taken.
 */
export async function takeAll(step: AdmissionStep): Promise<Taken> {
  const gpu = await takeGpu(step)
  try {
    return { gpu, engines: await takeEnginesUnderLease(step, gpu) }
  } catch (error) {
    gpu.grant?.release()
    throw error
  }
}

/**
 * The grants this admission took of its own, which it releases or hands to its process.
 * @param taken - Each grant taken.
 * @param taken.gpu - The GPU's turn.
 * @param taken.engines - The engines' grants.
 * @returns The grants this admission owns.
 */
const ownGrants = ({ gpu, engines }: Taken): PoolGrant[] =>
  [gpu.grant, engines.slots, engines.memory].filter((grant) => grant !== undefined)

/** An admission granted: what its launch is given, its record, and its release or handover. */
export type Granted = Readonly<{
  admission: Admission
  record: AdmissionRecord
  /**
   * Gives every grant it took, and its record, to process `pid`, held until that exits: their
   * records are left to the machine's keeper, which beats them while it runs.
   */
  pass: (pid: number) => void
  release: () => void
}>

/**
 * Whether the admission holds a checkout lease for what runs inside it: its caller's, except for a
 * started process, which outlives the call, or the one its enclosing admission holds.
 * @param step - The admission.
 * @param step.caller - Its caller, which may hold a lease.
 * @param step.run - The run, which may start a process.
 * @param step.parent - The enclosing admission, which may hold one.
 * @returns Whether it holds a lease.
 */
const holdsLease = ({ caller, run, parent }: AdmissionStep): boolean =>
  (caller.checkout !== undefined && run.holder !== 'started') || parent?.lease === true

/**
 * What the admission covers, as a process started inside it reads it back.
 * @param step - The admission.
 * @param taken - Its grants.
 * @returns The record.
 */
function recordOf(step: AdmissionStep, taken: Taken): AdmissionRecord {
  const { run, parent } = step
  const { gpu, engines } = taken
  return {
    token: randomUUID(),
    ...processRecord(process.pid),
    operation: run.operation,
    job: step.request.job?.record.id ?? null,
    checkout: step.ws.root,
    since: new Date().toISOString(),
    // The enclosing GPU grant carries down through a run that does not draw itself, as its slots do.
    ...optional('gpu', gpu.held ?? parent?.gpu),
    ...optional('slots', engines.slots?.token ?? parent?.slots),
    ...optional('memory', engines.memory?.token ?? parent?.memory),
    lease: holdsLease(step),
  }
}

/**
 * The notes of every grant capped to its pool, as one.
 * @param taken - Each grant taken.
 * @param taken.gpu - The GPU's turn.
 * @param taken.engines - The engines' grants.
 * @returns The notes, or an empty string for none.
 */
const noteOf = ({ gpu, engines }: Taken): string =>
  [gpu.grant?.note, engines.slots?.note, engines.memory?.note]
    .filter((each) => each !== undefined)
    .join(' ')

/**
 * What the launch is given: the environment naming `record`, its grant, waits and note.
 * @param step - The admission.
 * @param taken - Its grants.
 * @param record - Its record, which the environment names.
 * @returns The admission.
 */
function admissionOf(step: AdmissionStep, taken: Taken, record: AdmissionRecord): Admission {
  const { run, caller } = step
  const note = noteOf(taken)
  const base = 'machine' in run.inside ? caller.env : run.inside.env
  return {
    env: { ...base, [admissionVariable]: record.token },
    granted: { render: run.render ?? 'headless', timed: taken.gpu.held?.timed === true },
    waitedMs: (taken.gpu.grant?.waitedMs ?? 0) + taken.engines.waitedMs,
    ...(note === '' ? {} : { note }),
  }
}

/**
 * The admission a launch is given, recorded where a process started inside it finds it, its note
 * said to the caller's job log.
 * @param step - The admission.
 * @param taken - Its grants.
 * @returns The admission and its release.
 */
export function grantAdmission(step: AdmissionStep, taken: Taken): Granted {
  const { machine } = step.caller
  const { pools } = machine
  const record = recordOf(step, taken)
  const admission = admissionOf(step, taken, record)
  // Said before the launch, so a claim over the whole pool reaches its job's log however it ends.
  if (admission.note !== undefined) sayNote(step.caller.env, admission.note)
  const grants = ownGrants(taken)
  const releaseGrants = () => {
    for (const each of grants.toReversed()) each.release()
  }
  let forget: () => void
  try {
    forget = writeAdmission(pools, record)
  } catch (error) {
    releaseGrants()
    throw error
  }
  return {
    admission,
    record,
    pass: (pid) => {
      for (const each of grants) each.reown(pid)
      const own = grants.flatMap((each) => each.record ?? [])
      machine.keepHeld(pid, [...own, reownAdmission(pools, record, pid)])
    },
    release: () => {
      forget()
      releaseGrants()
    },
  }
}

/**
 * `{ [key]: value }`, or nothing for an undefined value.
 * @param key - The field's name.
 * @param value - Its value, if any.
 * @returns The one-field object, or an empty one.
 */
const optional = <V>(key: string, value: V | undefined) =>
  value === undefined ? {} : { [key]: value }
