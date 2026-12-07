// An admission's record on disk, under `<pools>/admissions/`: what it covers (its grant of each
// pool, by the token of that pool's holder record, and the checkout lease), named by one variable
// a child process inherits, so the admissions it starts take only what this one lacks.

import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { holdRecord } from './hold-record.ts'
import { holderGone } from './holder-gone.ts'
import { ownEnv } from './own-env.ts'
import { processRecord } from './process-record.ts'
import { assertProtocol } from './protocol.ts'
import { poolsRoot } from './slot-pool.ts'

/** The variable naming the admission a process runs inside: the one grant handover. */
export const admissionVariable = 'ENGINE_RUNTIME_ADMISSION'

const recordSchema = z.object({
  token: z.string(),
  pid: z.number().int().positive(),
  identity: z.string(),
  namespace: z.string(),
  operation: z.string(),
  job: z.string().nullable(),
  checkout: z.string(),
  since: z.string(),
  /** Its GPU grant: the GPU pool holder's token, and whether it has the card alone (timed). */
  gpu: z.object({ token: z.string(), timed: z.boolean() }).optional(),
  /** The holder tokens of its engine slots and its memory claim. */
  slots: z.string().optional(),
  memory: z.string().optional(),
  /** It holds its caller's checkout lease, so a launch inside it runs under that lease. */
  lease: z.boolean(),
})

/** What an admission covers, as its record holds it. */
export type AdmissionRecord = z.infer<typeof recordSchema>

const tokenPattern = /^[\w-]+$/u

/**
 * Where admission `token`'s record lives in the pools folder `pools`.
 * @param pools - The machine's pools folder.
 * @param token - The admission's token.
 * @returns The record's path.
 */
const recordPath = (pools: string, token: string): string =>
  join(pools, 'admissions', `${token}.json`)

/**
 * Writes `record` where a child finds it, beaten while held; returns its removal.
 * @param pools - The machine's pools folder.
 * @param record - The admission's record.
 * @returns Its removal.
 */
export function writeAdmission(pools: string, record: AdmissionRecord): () => void {
  const path = recordPath(pools, record.token)
  holdRecord(path, record)
  return () => {
    rmSync(path, { force: true })
  }
}

/**
 * Gives the admission to process `pid`: its record names that process, held until it exits. Returns
 * the record's file.
 * @param pools - The machine's pools folder.
 * @param record - The admission's record.
 * @param pid - The process it passes to.
 * @returns The record's path.
 */
export function reownAdmission(pools: string, record: AdmissionRecord, pid: number): string {
  const path = recordPath(pools, record.token)
  holdRecord(path, { ...record, ...processRecord(pid) })
  return path
}

/**
 * The live admission `env` names (admissionVariable), or undefined when it names none, or one whose
 * record is gone, unreadable, or whose holder has exited. One of another protocol fails
 * PROTOCOL_MISMATCH (assertProtocol).
 * @param pools - The machine's pools folder.
 * @param env - The environment that may name an admission.
 * @returns The live record, or undefined.
 */
export function liveAdmission(
  pools: string,
  env: Readonly<Record<string, string | undefined>>,
): AdmissionRecord | undefined {
  const token = env[admissionVariable]
  if (token === undefined || !tokenPattern.test(token)) return undefined
  const path = recordPath(pools, token)
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // Released, or mid-write.
    return undefined
  }
  assertProtocol(path, raw)
  const parsed = recordSchema.safeParse(raw)
  if (!parsed.success || parsed.data.token !== token) return undefined
  return holderGone(path, parsed.data) ? undefined : parsed.data
}

/**
 * Whether this process runs inside an admission, on the machine's pools, that holds engine memory.
 * @returns Whether it does.
 */
export const inMemoryClaim = (): boolean =>
  liveAdmission(poolsRoot(), ownEnv())?.memory !== undefined
