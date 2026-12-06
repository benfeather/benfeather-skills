import type { Finding } from './finding.ts'
import type { Ratchet } from './ratchet.ts'
import { RULE_IDS } from './rule-id.ts'

/** An allowlist entry: the fields that identify a finding. */
type Entry = Pick<Finding, 'skill' | 'rule' | 'subject'>

/** What the ratchet lets through and what it rejects. */
export type Verdict = {
  /** Findings the allowlist does not cover: new violations. */
  readonly unexpected: readonly Finding[]
  /** Allowlist entries no finding matched: fixed violations still listed. */
  readonly stale: readonly Pick<Finding, 'skill' | 'rule' | 'subject'>[]
}

const key = ({ skill, rule, subject }: Entry): string => JSON.stringify([skill, rule, subject])

/**
 * Every entry in the allowlist, a subject listed twice appearing twice.
 *
 * @param ratchet - The allowlist.
 * @returns Its entries.
 */
function entries(ratchet: Ratchet): Entry[] {
  return Object.entries(ratchet).flatMap(([skill, rules]) =>
    RULE_IDS.flatMap((rule) => (rules[rule] ?? []).map((subject) => ({ skill, rule, subject }))),
  )
}

/**
 * Matches findings against the ratchet allowlist one for one. Both an unexpected finding and a
 * stale entry fail the check, so the list only shrinks.
 *
 * @param findings - Every finding from this run.
 * @param ratchet - The allowlist.
 * @returns The findings it does not cover and the entries nothing matched.
 */
export function applyRatchet(findings: readonly Finding[], ratchet: Ratchet): Verdict {
  const remaining = new Map<string, Entry[]>()
  for (const entry of entries(ratchet)) {
    remaining.set(key(entry), [...(remaining.get(key(entry)) ?? []), entry])
  }
  const unexpected = findings.filter((finding) => {
    const matches = remaining.get(key(finding))
    return matches?.pop() === undefined
  })
  return { unexpected, stale: [...remaining.values()].flat() }
}
