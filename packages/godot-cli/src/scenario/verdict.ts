import { fullOutput, type ProcessResult } from 'dev-runtime'

import { engineErrors } from '../core/engine-errors.ts'

/** A process's result, as a report reads it. */
export type ProcessView = Readonly<Omit<ProcessResult, 'command'>> & {
  readonly command: readonly string[]
}

/** A copy's report, as scenarioWorker returns it. */
export interface CopyReport {
  readonly role: string
  readonly ok: boolean
  readonly seed?: number
  readonly exitCode?: number
  readonly timedOut?: boolean
  readonly checks?: number | null
  readonly failures?: number | null
  readonly log?: string | null
  readonly errors?: readonly string[]
  readonly stopped?: string
  readonly error?: string
}

/** FullOutput of a readonly result. */
export const outputOf = (result: ProcessView): string =>
  fullOutput({ ...result, command: [...result.command] })

/**
 * A copy's verdict from its output: it passes on exit 0 before its timeout with a tally of at least
 * one check and no failures, and no engine error logged. With `seedPattern` (the profile's
 * scenarios.seedPattern, its first group the number) it also gives the first seed the copy logged
 * it played.
 */
export function analyzeCopy(result: ProcessView, seedPattern?: string): unknown {
  const text = outputOf(result)
  const pattern = seedPattern ?? ''
  const seed = (pattern === '' ? undefined : new RegExp(pattern, 'u').exec(text)?.[1]) ?? ''
  const tally = [...text.matchAll(/(?:Scenario:|[^\n]+ tests:) (\d+) checks, (\d+) failures/gu)].at(
    -1,
  )
  return {
    ...(seed === '' ? {} : { seed: Number(seed) }),
    ok:
      result.exitCode === 0 &&
      !result.timedOut &&
      tally !== undefined &&
      Number(tally[1]) > 0 &&
      Number(tally[2]) === 0 &&
      !engineErrors.test(text),
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    checks: tally ? Number(tally[1]) : null,
    failures: tally ? Number(tally[2]) : null,
    log: result.log,
    errors: text
      .split('\n')
      .filter((line) =>
        /(?:ERROR:|FAIL|drive\.gd:|leaked at exit|still in use at exit)/u.test(line),
      )
      .slice(0, 12),
  }
}
