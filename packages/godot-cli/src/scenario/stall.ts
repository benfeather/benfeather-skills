import { softwareStallLimits } from './software-stall-limits.ts'

// The driver contract's two line formats (scenario run's description):
// "Scenario: a hitch of N ms, at T s" for a frame of N ms, and a step done, a check
// ("Scenario: PASS ..." or "Scenario: FAIL ...") or a wait met ("Scenario: X, at T s").
const hitch = /^Scenario: a hitch of (\d+(?:\.\d+)?) ms\b(?:.*, at (\d+(?:\.\d+)?) s)?/u
const step = /^Scenario: (?:(?:PASS|FAIL) |(?!a hitch of ).*, at \d+(?:\.\d+)? s$)/u

/**
 * How a software-drawn copy stalled: a second frame over hitchMs (`frame`, its ms), or frames of
 * countsMs or more summing over totalMs (`sum`, the sum); `at` is the driver's time of the hitch
 * that broke it.
 */
export type Stall = Readonly<{ kind: 'frame' | 'sum'; ms: number; at?: number }>

/**
 * A hitch line's frame time in ms and the driver's time of it, or undefined for another line.
 * @param line - The line.
 * @returns A hitch line's frame time in ms and the driver's time of it, or undefined for another
 *   line.
 */
function hitchOf(line: string): { ms: number; at?: number } | undefined {
  const found = hitch.exec(line)
  if (found === null) return undefined
  return found[2] === undefined
    ? { ms: Number(found[1]) }
    : { ms: Number(found[1]), at: Number(found[2]) }
}

/** The hitches so far: the sum of those that count toward it, and how many were over hitchMs. */
type Tally = Readonly<{ total: number; long: number }>

/**
 * `tally` with a hitch of `ms` added.
 * @param tally - The tally.
 * @param tally.total - The total.
 * @param tally.long - The long.
 * @param ms - The milliseconds.
 * @returns The tally.
 */
const counted = ({ total, long }: Tally, ms: number): Tally => ({
  total: ms >= softwareStallLimits.countsMs ? total + ms : total,
  long: ms > softwareStallLimits.hitchMs ? long + 1 : long,
})

/**
 * The stall `tally` shows at the hitch `found`, if it broke a limit.
 * @param tally - The tally.
 * @param found - What was found.
 * @returns The stall `tally` shows at the hitch `found`, if it broke a limit.
 */
function brokenBy(tally: Tally, found: Readonly<{ ms: number; at?: number }>): Stall | undefined {
  if (tally.long > 1) return { kind: 'frame', ...found }
  return tally.total > softwareStallLimits.totalMs
    ? { kind: 'sum', ...found, ms: tally.total }
    : undefined
}

/**
 * The stall a software-drawn copy's log shows before the scenario's first step
 * (softwareStallLimits): a second hitch over hitchMs, or hitches of countsMs or more summing over
 * totalMs. Null once a step comes first, as no later hitch counts; undefined while there is
 * neither.
 * @param log - The log file.
 * @returns The stall a software-drawn copy's log shows before the scenario's first step.
 */
export function softwareStall(log: string): Stall | null | undefined {
  let tally = { total: 0, long: 0 }
  for (const line of log.split('\n')) {
    if (step.test(line)) return null
    const found = hitchOf(line)
    if (found === undefined) continue
    tally = counted(tally, found.ms)
    const stall = brokenBy(tally, found)
    if (stall !== undefined) return stall
  }
  return undefined
}
