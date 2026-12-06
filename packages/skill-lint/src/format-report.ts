import type { Verdict } from './apply-ratchet.ts'
import type { Finding } from './finding.ts'

/** What a run found and how the ratchet judged it. */
export type Run = {
  readonly skills: number
  readonly findings: readonly Finding[]
  readonly verdict: Verdict
  readonly ratchetPath: string
}

/**
 * One finding on one line: where, which rule, what, and why.
 *
 * @param finding - The finding.
 * @returns Its report line.
 */
function describe(finding: Finding): string {
  const where = finding.where ?? finding.skill
  const detail = finding.detail === undefined ? '' : ` (${finding.detail})`
  return `  ${finding.skill}/${where}  ${finding.rule}  ${finding.subject}${detail}`
}

/**
 * Formats a run's result for the terminal: one line per new violation and per stale allowlist
 * entry, then a summary line.
 *
 * @param run - The run's counts, findings and ratchet verdict.
 * @returns The report's lines.
 */
export function formatReport(run: Run): string[] {
  const { unexpected, stale } = run.verdict
  const allowed = run.findings.length - unexpected.length
  const lines = [
    ...(unexpected.length > 0
      ? ['New violations (fix them):', ...unexpected.map((finding) => describe(finding))]
      : []),
    ...(stale.length > 0
      ? [
          `Stale allowlist entries (delete them from ${run.ratchetPath}):`,
          ...stale.map(({ skill, rule, subject }) => `  ${skill}  ${rule}  ${subject}`),
        ]
      : []),
  ]
  const verdict = lines.length === 0 ? 'ok' : 'FAILED'
  return [
    ...lines,
    `skill-lint ${verdict}: ${run.skills} skills, ${unexpected.length} new, ${stale.length} stale, ${allowed} allowlisted`,
  ]
}
