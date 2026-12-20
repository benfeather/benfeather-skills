import { fullOutput, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { engineErrors } from '../core/engine-errors.ts'
import { withoutKnownErrors } from '../core/known-errors.ts'
import { compileErrors } from '../engine/godot.ts'
import type { ScenarioWork } from './copies.ts'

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

/**
 * FullOutput of a readonly result.
 * @param result - The result.
 * @returns The text.
 */
const outputOf = (result: ProcessView): string =>
  fullOutput({ ...result, command: [...result.command] })

/**
 * A copy's last tally line, `Scenario: N checks, M failures`: its counts, or null for each without
 * one.
 * @param text - The text.
 * @returns A copy's last tally line, `Scenario: N checks, M failures`.
 */
function copyTally(text: string): { checks: number | null; failures: number | null } {
  const tally = [...text.matchAll(/(?:Scenario:|[^\n]+ tests:) (\d+) checks, (\d+) failures/gu)].at(
    -1,
  )
  return tally === undefined
    ? { checks: null, failures: null }
    : { checks: Number(tally[1]), failures: Number(tally[2]) }
}

/**
 * The first seed `seedPattern` (its first group the number) finds in a copy's output, if any.
 * @param text - The text.
 * @param seedPattern - The seed pattern.
 * @returns The first seed `seedPattern`.
 */
function playedSeed(text: string, seedPattern: string | undefined): { seed?: number } {
  const seed =
    seedPattern === undefined || seedPattern === ''
      ? undefined
      : new RegExp(seedPattern, 'u').exec(text)?.[1]
  return seed === undefined || seed === '' ? {} : { seed: Number(seed) }
}

/**
 * A copy's verdict from its output: it passes on exit 0 before its timeout with a tally of no
 * failures, and no engine error logged that the project doesn't know about. A copy may check nothing itself (a client that only joins);
 * the run fails when none of its copies checked anything (workers/scenario.ts). With `seedPattern`
 * (the profile's scenarios.seedPattern, its first group the number) it also gives the first seed
 * the copy logged it played.
 * @param result - The result.
 * @param work - The copy's run: the errors that don't fail it (engine.knownErrors), and the
 *   profile's seedPattern.
 * @returns A copy's verdict from its output.
 */
export function analyzeCopy(
  result: ProcessView,
  work: Pick<ScenarioWork, 'knownErrors'> &
    Readonly<{ network: Pick<ScenarioWork['network'], 'seedPattern'> }>,
): Omit<CopyReport, 'role' | 'stopped' | 'error'> {
  const text = withoutKnownErrors(outputOf(result), work.knownErrors)
  const { checks, failures } = copyTally(text)
  const clean = result.exitCode === 0 && !result.timedOut && !engineErrors.test(text)
  return {
    ...playedSeed(text, work.network.seedPattern),
    ok: clean && checks !== null && failures === 0,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    checks,
    failures,
    log: result.log,
    errors: text
      .split('\n')
      .filter((line) =>
        /(?:ERROR:|FAIL|drive\.gd:|leaked at exit|still in use at exit)/u.test(line),
      )
      .slice(0, 12),
  }
}

/**
 * How a copy's end stops the others: a copy that fails to load a script at once; any other failure
 * after a grace that lets them print their own tallies and errors. A failed headless client of a
 * drawing host stops none, so the host plays on to its end and keeps its later shots and frames,
 * though the run still fails; a pass stops none.
 * @param work - The work.
 * @param role - The role.
 * @param result - The result.
 * @returns How a copy's end stops the others.
 */
export function endStops(
  work: Pick<ScenarioWork, 'headlessClients' | 'render'>,
  role: string,
  result: ProcessView,
): 'now' | 'grace' | 'kept' | 'none' {
  if (compileErrors.test(outputOf(result))) return 'now'
  if (result.exitCode === 0 && !result.timedOut) return 'none'
  return role !== 'host' && work.headlessClients === true && work.render !== 'headless'
    ? 'kept'
    : 'grace'
}
