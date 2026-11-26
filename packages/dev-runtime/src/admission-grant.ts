// An admission's grants taken in order and given to its launch: the record a process started
// inside it inherits, and the release or handover of everything it took.

import { randomUUID } from 'node:crypto'

import { takeEngines, type EngineGrants } from './admission-engines.ts'
import { takeGpu, type GpuTurn } from './admission-gpu.ts'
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

/** Every grant in order; each taken grant is given back should a later one fail. */
export async function takeAll(step: AdmissionStep): Promise<Taken> {
  const gpu = await takeGpu(step)
  try {
    return { gpu, engines: await takeEngines(step) }
  } catch (error) {
    gpu.grant?.release()
    throw error
  }
}

/** The grants this admission took of its own, which it releases or hands to its process. */
const ownGrants = ({ gpu, engines }: Taken): PoolGrant[] =>
  [gpu.grant, engines.slots, engines.memory].filter((grant) => grant !== undefined)

/** An admission granted: what its launch is given, its record, and its release or handover. */
export type Granted = Readonly<{
  admission: Admission
  record: AdmissionRecord
  /** Gives every grant it took, and its record, to process `pid`, held until that exits. */
  pass: (pid: number) => void
  release: () => void
}>

/**
 * The admission a launch is given, recorded where a process started inside it finds it, its note
 * said to the caller's job log.
 */
export function grantAdmission(step: AdmissionStep, taken: Taken): Granted {
  const { run, parent, caller } = step
  const token = randomUUID()
  const record = {
    token,
    ...processRecord(process.pid),
    operation: run.operation,
    job: step.request.job?.record.id ?? null,
    checkout: step.ws.root,
    since: new Date().toISOString(),
    ...(taken.gpu.held === undefined ? {} : { gpu: taken.gpu.held }),
    ...optional('slots', taken.engines.slots?.token ?? parent?.slots),
    ...optional('memory', taken.engines.memory?.token ?? parent?.memory),
    lease: run.readsImport || parent?.lease === true,
  }
  const notes = [taken.gpu.grant?.note, taken.engines.slots?.note, taken.engines.memory?.note]
  const note = notes.filter((each) => each !== undefined).join(' ')
  // Said before the launch, so a claim over the whole pool reaches its job's log however it ends.
  if (note !== '') sayNote(caller.env, note)
  const base = 'machine' in run.inside ? caller.env : run.inside.env
  const admission: Admission = {
    env: { ...base, [admissionVariable]: token },
    granted: { render: run.render ?? 'headless', timed: taken.gpu.held?.timed === true },
    waitedMs: (taken.gpu.grant?.waitedMs ?? 0) + taken.engines.waitedMs,
    ...(note === '' ? {} : { note }),
  }
  const grants = ownGrants(taken)
  const releaseGrants = () => {
    for (const each of grants.toReversed()) each.release()
  }
  let forget: () => void
  try {
    forget = writeAdmission(caller.machine.pools, record)
  } catch (error) {
    releaseGrants()
    throw error
  }
  return {
    admission,
    record,
    pass: (pid) => {
      for (const each of grants) each.reown(pid)
      reownAdmission(caller.machine.pools, record, pid)
    },
    release: () => {
      forget()
      releaseGrants()
    },
  }
}

/** `{ [key]: value }`, or nothing for an undefined value. */
const optional = <K extends string>(key: K, value: string | undefined) =>
  value === undefined ? {} : { [key]: value }
