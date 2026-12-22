// Whether a bench meets its targets. A target is met or missed only when every run agrees, so that
// noise never decides one.
import { z } from 'zod'

import { metrics, type Reading, type Readings } from './measure.ts'
import type { Targets } from './bench-file.ts'

/** A target held against one segment. */
export const check = z.object({
  segment: z.string(),
  metric: z.enum(metrics),
  target: z.number(),
  verdict: z.enum(['pass', 'fail', 'close', 'unmeasured']),
})

/** A target held against one segment, and how it came out. */
export type Check = Readonly<z.infer<typeof check>>

function judge(reading: Reading | undefined, target: number): Check['verdict'] {
  if (reading === undefined || reading === null) return 'unmeasured'
  const met = reading.runs.filter((value) => value <= target).length
  if (met === reading.runs.length) return 'pass'
  return met === 0 ? 'fail' : 'close'
}

/**
 * Holds every segment to every target.
 * @param segments - The segments' readings.
 * @param targets - The most each metric may be.
 * @returns A check for each pair.
 */
export const checkTargets = (
  segments: readonly Readonly<{ name: string; numbers: Readings }>[],
  targets: Targets,
): Check[] =>
  segments.flatMap(({ name, numbers }) =>
    metrics.flatMap((metric): Check[] => {
      const target = targets[metric]
      if (target === undefined) return []
      return [{ segment: name, metric, target, verdict: judge(numbers[metric], target) }]
    }),
  )

/**
 * The whole bench's verdict: a miss fails it, and it passes only when every target is met.
 * @param checks - Its checks.
 * @returns The verdict.
 */
export function verdictOf(checks: readonly Check[]): 'pass' | 'fail' | 'undecided' | 'no targets' {
  if (checks.length === 0) return 'no targets'
  if (checks.some((each) => each.verdict === 'fail')) return 'fail'
  return checks.every((each) => each.verdict === 'pass') ? 'pass' : 'undecided'
}
