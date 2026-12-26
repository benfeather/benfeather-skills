import type { GradingContext } from './grade-cohort.ts'
import type { Effort, Harness, Tier } from './harness.ts'
import { graderFor, HARNESSES, leanGrader, namedGrader } from './harnesses/all.ts'
import type { Orders } from './pair-order.ts'
import { MIN_SPLIT_RUNS } from './run-variance.ts'

/** The model tiers `--tier` takes. */
export const TIERS: readonly Tier[] = ['fast', 'standard', 'deep']

/** The reasoning efforts `--effort` takes. */
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high']

/** How many orders of each pair `--orders` takes. */
export const ORDERS: readonly Orders[] = ['both', 'one']

/** The command line is wrong. */
export class UsageError extends Error {}

/**
 * Checks a flag's value against its allowed values.
 *
 * @param name - The flag.
 * @param value - Its value.
 * @param allowed - The values it may take.
 * @returns The value, narrowed.
 * @throws UsageError when it is none of them.
 */
export function oneOf<T extends string>(
  name: string,
  value: string | undefined,
  allowed: readonly T[],
): T {
  const match = allowed.find((option) => option === value)
  if (match === undefined) throw new UsageError(`--${name} must be one of ${allowed.join(', ')}`)
  return match
}

/**
 * Finds the harness `--harness` names.
 *
 * @param name - The flag's value.
 * @returns The harness.
 * @throws UsageError when it names none.
 */
export function chosenHarness(name: string | undefined): Harness {
  const harness = HARNESSES.get(name ?? '')
  if (harness === undefined)
    throw new UsageError(`--harness must be one of ${[...HARNESSES.keys()].join(', ')}`)
  return harness
}

/**
 * Reads the turn limit `--trigger` sets.
 *
 * @param text - The flag's value.
 * @returns The limit, or undefined for a full run.
 * @throws UsageError when it is not a whole number above zero.
 */
export function chosenTurns(text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  if (!/^[1-9]\d*$/u.test(text)) throw new UsageError('--trigger must be a whole number of turns')
  return Number(text)
}

/**
 * Reads how many of something is left to pay for.
 *
 * @param name - The flag.
 * @param text - Its value.
 * @returns The number.
 * @throws UsageError when it is not a whole number.
 */
export function chosenNumber(name: string, text: string | undefined): number {
  if (text === undefined || !/^\d+$/u.test(text)) {
    throw new UsageError(`--${name} must be a whole number`)
  }
  return Number(text)
}

/**
 * Finds the grader `--grader` names, for every run.
 *
 * @param name - The flag's value.
 * @returns The grader.
 * @throws UsageError when it names none.
 */
function chosenGrader(name: string): Harness {
  const grader = namedGrader(name)
  if (grader === undefined) {
    throw new UsageError(`--grader must be <${[...HARNESSES.keys()].join('|')}>:<model>`)
  }
  return grader
}

/** How many runs `pilot` takes when `--count` doesn't say. */
const PILOT_RUNS = 6

/** The margin `pilot` sizes a cohort for when `--margin` doesn't say. */
const PILOT_MARGIN = 0.3

/**
 * Reads how many runs `--count` asks a pilot for.
 *
 * @param text - The flag's value.
 * @returns The count.
 * @throws UsageError when it is not a whole number of at least {@link MIN_SPLIT_RUNS}.
 */
export function chosenCount(text: string | undefined): number {
  if (text === undefined) return PILOT_RUNS
  if (!/^\d+$/u.test(text) || Number(text) < MIN_SPLIT_RUNS) {
    throw new UsageError(`--count must be a whole number of at least ${MIN_SPLIT_RUNS} runs`)
  }
  return Number(text)
}

/**
 * Reads the margin `--margin` asks a cohort to find.
 *
 * @param text - The flag's value.
 * @returns The margin.
 * @throws UsageError when it is not over 0 and at most 1.
 */
export function chosenMargin(text: string | undefined): number {
  if (text === undefined) return PILOT_MARGIN
  const margin = Number(text)
  if (!(margin > 0 && margin <= 1)) throw new UsageError('--margin must be over 0 and at most 1')
  return margin
}

/**
 * Finds who judges a pilot: the grader `--grader` names, else each harness's default, in the lean
 * call where it has one.
 *
 * @param name - The flag's value.
 * @returns The grader for a harness's runs.
 * @throws UsageError when it names none.
 */
export function leanestGrader(name: string | undefined): GradingContext['graderFor'] {
  const named = name === undefined ? undefined : chosenGrader(name)
  return (harness) => {
    const grader = named ?? graderFor(harness)
    return leanGrader(grader) ?? grader
  }
}

/** The `scorecard` flags that say how judgements are made. */
export interface GradingFlags {
  readonly grader?: string | undefined
  readonly lean: boolean
  readonly orders?: string | undefined
}

/**
 * Reads how judgements are made: who grades (the grader `--grader` names, else each harness's
 * default), whether in the lean call, and in how many orders, if `--orders` says.
 *
 * @param flags - The flags' values.
 * @returns That part of the grading context.
 * @throws UsageError when a flag's value is none it takes. Its `graderFor` throws one when
 *   `--lean` meets a grader that has no lean call.
 */
export function gradingOptions(flags: GradingFlags): Pick<GradingContext, 'graderFor' | 'orders'> {
  const orders = flags.orders === undefined ? undefined : oneOf('orders', flags.orders, ORDERS)
  const named = flags.grader === undefined ? undefined : chosenGrader(flags.grader)
  return {
    orders,
    graderFor: (harness) => {
      const grader = named ?? graderFor(harness)
      const called = flags.lean ? leanGrader(grader) : grader
      if (called === undefined) throw new UsageError('--lean needs a claude grader')
      return called
    },
  }
}
