// The deadline of a `gui` call in a test: one no load reaches, or one the test brings on itself once
// the start is in the phase it is about. The call's deadline is on Date's clock.
import { existsSync, readFileSync } from 'node:fs'

import { readJson } from '@benfeather-skills/engine-runtime'
import { until, waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { vi } from 'vitest'

import type { Session } from '../src/execute.ts'
import { ownedOn, type OwnedGui } from '../src/gui-owned.ts'
import type { GuiRequest } from '../src/gui-request.ts'

/** The seconds a call waits where its deadline isn't what the test is about: as long as a wait may be. */
export const unhurriedS = waitLimitMs / 1000

/** Holds Date still, so no call reaches its deadline before `passS`. Undo with vi.useRealTimers. */
export function holdDeadlines(): void {
  vi.useFakeTimers({ toFake: ['Date'] })
}

/**
 * Moves a held Date on, past the deadline of each call that waits less than `seconds`.
 * @param seconds - How far.
 */
export function passS(seconds: number): void {
  vi.setSystemTime(Date.now() + seconds * 1000)
}

/**
 * Waits for the start recorded on `port` to be `at` a phase.
 * @param s - The session that started it.
 * @param port - Its port.
 * @param at - Whether the start is there.
 * @returns The start's record.
 */
export function startAt(
  s: Session,
  port: number,
  at: (record: OwnedGui) => boolean = () => true,
): Promise<OwnedGui> {
  return until(() => {
    const record = ownedOn(s.env, port)
    return record !== null && at(record) && record
  })
}

/**
 * Whether a fake Blender in `hang` runs, its log open.
 * @param record - The start's record.
 * @returns Whether it does.
 */
export const hanging = (record: OwnedGui): boolean =>
  existsSync(record.log) && readFileSync(record.log, 'utf8').includes('hanging')

/**
 * Whether the start's Blender has written its status.
 * @param record - The start's record.
 * @returns Whether it has.
 */
export const reported = (record: OwnedGui): boolean =>
  existsSync(readJson<GuiRequest>(record.request).status)

/**
 * What a call left running while the test goes on settles to: its value, or the error it rejects
 * with, handled from the start so a rejection that comes before the test looks at it is never
 * unhandled, which fails the run.
 * @param call - The call.
 * @returns Its value or its error.
 */
export async function settled(call: Promise<unknown>): Promise<unknown> {
  try {
    return await call
  } catch (error) {
    return error
  }
}
