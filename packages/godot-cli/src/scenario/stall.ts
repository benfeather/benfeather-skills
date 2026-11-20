import { softwareStallLimits } from './software-stall-limits.ts'

// The driver contract's two line formats (scenario run's description, the README):
// "Scenario: a hitch of N ms, at T s" for a frame of N ms, and a step done, a check
// ("Scenario: PASS ..." or "Scenario: FAIL ...") or a wait met ("Scenario: X, at T s").
const hitch = /^Scenario: a hitch of (\d+(?:\.\d+)?) ms\b.*$/u
const step = /^Scenario: (?:(?:PASS|FAIL) |(?!a hitch of ).*, at \d+(?:\.\d+)? s$)/u

/**
 * The hitch line at which a software-drawn copy's log, before the scenario's first step, shows a
 * stall (softwareStallLimits): a second hitch over hitchMs, or hitches of countsMs or more summing
 * over totalMs. Null once a step comes first, as no later hitch counts; undefined while there is
 * neither.
 */
export function softwareStall(log: string): string | null | undefined {
  let total = 0
  let long = 0
  for (const line of log.split('\n')) {
    if (step.test(line)) return null
    const ms = hitch.exec(line)?.[1]
    if (ms === undefined) continue
    if (Number(ms) >= softwareStallLimits.countsMs) total += Number(ms)
    if (Number(ms) > softwareStallLimits.hitchMs) long++
    if (long > 1 || total > softwareStallLimits.totalMs) return line
  }
  return undefined
}
