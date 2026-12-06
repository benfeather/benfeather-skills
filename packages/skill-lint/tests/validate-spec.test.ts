import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { Exec } from '../src/exec.ts'
import { validateSpec } from '../src/validate-spec.ts'
import { FIXTURES } from './fixtures.ts'

const CLEAN = join(FIXTURES, 'clean', 'clean-skill')
const USER_INVOKED = join(FIXTURES, 'clean', 'user-invoked')

const replying =
  (exitCode: number, output: string): Exec =>
  async () => ({ exitCode, output })

describe('validateSpec', () => {
  it('finds nothing in a valid skill', async () => {
    expect(await validateSpec(CLEAN, replying(0, `Valid skill: ${CLEAN}\n`))).toEqual([])
  })

  it('turns each listed error into a spec finding for the skill', async () => {
    const output = `Validation failed for ${CLEAN}:\n  - Bad field\n  - Bad name\n`
    const findings = await validateSpec(CLEAN, replying(1, output))
    expect(findings.map(({ skill, rule, subject }) => [skill, rule, subject])).toEqual([
      ['clean-skill', 'spec', 'Bad field'],
      ['clean-skill', 'spec', 'Bad name'],
    ])
  })

  it('runs skills-ref validate on the folder itself when it has no harness fields', async () => {
    let seen: readonly string[] = []
    await validateSpec(CLEAN, async (command) => {
      seen = command
      return { exitCode: 0, output: '' }
    })
    expect(seen.slice(-3)).toEqual(['skills-ref', 'validate', CLEAN])
  })

  it('runs skills-ref on a same-named copy without harness fields, then removes it', async () => {
    let staged = ''
    let stagedText = ''
    await validateSpec(USER_INVOKED, async (command) => {
      staged = command.at(-1) ?? ''
      stagedText = await readFile(join(staged, 'SKILL.md'), 'utf8')
      return { exitCode: 0, output: '' }
    })
    expect(basename(staged)).toBe('user-invoked')
    expect(staged).not.toBe(USER_INVOKED)
    expect(stagedText).toContain('name: user-invoked')
    expect(stagedText).not.toContain('disable-model-invocation')
    await expect(stat(staged)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('runs skills-ref on a folder without SKILL.md, which skills-ref reports', async () => {
    const empty = join(FIXTURES, 'clean')
    let seen: readonly string[] = []
    await validateSpec(empty, async (command) => {
      seen = command
      return { exitCode: 0, output: '' }
    })
    expect(seen.at(-1)).toBe(empty)
  })

  it('fails as a broken validator when it exits non-zero without listing errors', async () => {
    await expect(validateSpec(CLEAN, replying(2, 'network down'))).rejects.toMatchObject({
      reason: 'validator-failed',
    })
  })
})
