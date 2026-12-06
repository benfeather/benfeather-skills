import type { Finding } from './finding.ts'
import type { Ratchet } from './ratchet.ts'

/**
 * Builds the allowlist that covers exactly these findings, for recording a baseline.
 *
 * @param findings - Every finding from a run.
 * @returns The allowlist, skills and rules in sorted order.
 */
export function toRatchet(findings: readonly Finding[]): Ratchet {
  const ratchet: Record<string, Record<string, string[]>> = {}
  for (const { skill, rule, subject } of findings.toSorted((a, b) =>
    `${a.skill} ${a.rule}`.localeCompare(`${b.skill} ${b.rule}`),
  )) {
    const rules = (ratchet[skill] ??= {})
    ;(rules[rule] ??= []).push(subject)
  }
  return ratchet
}
