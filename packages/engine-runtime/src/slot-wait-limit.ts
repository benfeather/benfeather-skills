// How long a launch waits for slots without the queue ahead of it moving: the caller's wait, else
// ENGINE_RUNTIME_SLOT_WAIT, else a default that depends on whether it runs inside a job.

import type { Job } from './jobs.ts'
import { ownEnv } from './own-env.ts'

/** The variable that sets, in seconds, how long a launch and those it starts wait for slots. */
export const slotWaitVariable = 'ENGINE_RUNTIME_SLOT_WAIT'

/**
 * How long a foreground launch waits for slots without the queue ahead of it moving, unless told
 * otherwise; the checkout lease's wait.
 */
const defaultSlotWaitMs = 90_000

/**
 * A ENGINE_RUNTIME_SLOT_WAIT setting in milliseconds: its seconds, or Infinity for `Infinity`; undefined
 * when it is unset, blank or not a number of seconds, which leaves the caller's default.
 * @param setting - The setting.
 * @returns The milliseconds, or undefined.
 */
export function parseSlotWait(setting: string | undefined): number | undefined {
  if (setting === undefined || setting.trim() === '') return undefined
  const seconds = Number(setting)
  return seconds >= 0 ? seconds * 1000 : undefined
}

/**
 * How long a launch waits for slots without the queue ahead of it moving: `waitMs` when the caller
 * gives it, else ENGINE_RUNTIME_SLOT_WAIT (seconds; Infinity waits however long), else however long
 * inside a job and 90 s outside one.
 * @param waitMs - The caller's wait, if any.
 * @param env - The environment that may set it.
 * @param job - The job the launch runs in, if any.
 * @returns The milliseconds.
 */
export function slotWaitMs(
  waitMs: number | undefined,
  env: Readonly<Record<string, string | undefined>> | undefined,
  job: Job | undefined,
): number {
  if (waitMs !== undefined) return waitMs
  const setting = parseSlotWait(env?.[slotWaitVariable] ?? ownEnv()[slotWaitVariable])
  if (setting !== undefined) return setting
  return job ? Number.POSITIVE_INFINITY : defaultSlotWaitMs
}
