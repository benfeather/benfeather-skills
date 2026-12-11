// The limit that stopped a scenario run (its budget, its timeout, a software stall) as its case's
// failure: measured against its bound, and when.
import type { Failure } from '../verdict/case.ts'
import type { CopyStall } from './copies.ts'
import type { ScenarioRun } from './iteration.ts'
import { overBudget } from './plan.ts'
import { softwareStallLimits } from './software-stall-limits.ts'
import { stallMessage } from './stall-message.ts'

/** A failure as a limit gives it, with what to do about it; the text is the run's own. */
export type LimitFailure = Omit<Failure, 'text'> & Readonly<{ advice?: string }>

/**
 * Milliseconds as seconds to a tenth: `45 s`, `12.3 s`.
 * @param ms - The milliseconds.
 * @returns The text.
 */
const secondsOf = (ms: number): string => `${Math.round(ms / 100) / 10} s`

/**
 * A software stall: the second long frame, or the long frames' sum, against its limit.
 * @param stall - The stall.
 * @returns A software stall.
 */
function stallFailure(stall: CopyStall): LimitFailure {
  const { hitchMs, countsMs, totalMs } = softwareStallLimits
  const stalled = `${stall.role} stalled drawing in software before its first step`
  const at = {
    ...(stall.at === undefined ? {} : { at: `${stall.at} s` }),
    advice: stallMessage(stall.role),
  }
  return stall.kind === 'frame'
    ? {
        point: `${stalled}: a second long frame`,
        measured: secondsOf(stall.ms),
        bound: `${secondsOf(hitchMs)} a frame`,
        ...at,
      }
    : {
        point: `${stalled}: its long frames summed`,
        measured: secondsOf(stall.ms),
        bound: `${secondsOf(totalMs)} in frames of ${secondsOf(countsMs)} or more`,
        ...at,
      }
}

/**
 * A copy that timed out: the run's wall time against its budget or timeout.
 * @param run - The run.
 * @returns A copy that timed out.
 */
function timeoutFailure(run: ScenarioRun): LimitFailure | undefined {
  const copy = run.copies?.find((c) => c.timedOut === true)
  if (copy === undefined || run.timeout === undefined) return undefined
  const measured = run.seconds === undefined ? {} : { measured: `${run.seconds} s` }
  if (run.budget === undefined)
    return { point: `${copy.role} timed out`, ...measured, bound: `${run.timeout} s timeout` }
  const kind = run.budget === 'shots' ? 'shot' : 'check'
  return {
    point: `${copy.role} stopped at the ${kind} budget`,
    ...measured,
    bound: `${run.timeout} s (scenarios.${kind}Budget)`,
    advice: overBudget(run.name, run.budget),
  }
}

/**
 * The failure of a run a limit stopped: a copy's software stall, else a copy's timeout at the run's
 * budget or timeout; undefined for a run no limit stopped.
 *
 * @param run - The failed run, with the limits it played under
 * @returns The failure of a run a limit stopped.
 */
export function limitFailure(run: ScenarioRun): LimitFailure | undefined {
  return run.stall === undefined ? timeoutFailure(run) : stallFailure(run.stall)
}
