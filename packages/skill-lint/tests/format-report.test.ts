import { describe, expect, it } from 'vitest'

import type { Finding } from '../src/finding.ts'
import { formatReport } from '../src/format-report.ts'

const finding: Finding = {
  skill: 'demo',
  rule: 'model-names',
  subject: 'Opus',
  where: 'SKILL.md:3',
}
const bare: Finding = {
  skill: 'demo',
  rule: 'spec',
  subject: 'Bad field',
  detail: 'from skills-ref',
}
const run = { skills: 2, ratchetPath: 'ratchet.json' }

describe('formatReport', () => {
  it('reports a clean run in one line', () => {
    const lines = formatReport({
      ...run,
      findings: [finding],
      verdict: { unexpected: [], stale: [] },
    })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/ok/u)
  })

  it('lists each new violation and stale entry, then fails', () => {
    const stale = { skill: 'demo', rule: 'spec', subject: 'Old' } as const
    const lines = formatReport({
      ...run,
      findings: [finding, bare],
      verdict: { unexpected: [finding, bare], stale: [stale] },
    })
    expect(lines.join('\n')).toContain('demo/SKILL.md:3')
    expect(lines.join('\n')).toContain('from skills-ref')
    expect(lines.join('\n')).toContain('Old')
    expect(lines.at(-1)).toMatch(/FAILED/u)
  })
})
