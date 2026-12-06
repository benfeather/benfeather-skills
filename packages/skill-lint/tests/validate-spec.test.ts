import { describe, expect, it } from 'vitest'

import type { Exec } from '../src/exec.ts'
import { validateSpec } from '../src/validate-spec.ts'

const replying =
  (exitCode: number, output: string): Exec =>
  async () => ({ exitCode, output })

describe('validateSpec', () => {
  it('finds nothing in a valid skill', async () => {
    expect(
      await validateSpec('skills/audit-md', replying(0, 'Valid skill: skills/audit-md\n')),
    ).toEqual([])
  })

  it('turns each listed error into a spec finding for the skill', async () => {
    const output = 'Validation failed for skills/audit-md:\n  - Bad field\n  - Bad name\n'
    const findings = await validateSpec('skills/audit-md', replying(1, output))
    expect(findings.map(({ skill, rule, subject }) => [skill, rule, subject])).toEqual([
      ['audit-md', 'spec', 'Bad field'],
      ['audit-md', 'spec', 'Bad name'],
    ])
  })

  it('runs skills-ref validate on the folder', async () => {
    let seen: readonly string[] = []
    await validateSpec('skills/audit-md', async (command) => {
      seen = command
      return { exitCode: 0, output: '' }
    })
    expect(seen.slice(-3)).toEqual(['skills-ref', 'validate', 'skills/audit-md'])
  })

  it('fails as a broken validator when it exits non-zero without listing errors', async () => {
    await expect(
      validateSpec('skills/audit-md', replying(2, 'network down')),
    ).rejects.toMatchObject({
      reason: 'validator-failed',
    })
  })
})
