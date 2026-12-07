import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { lintSkills } from '../src/lint-skills.ts'

const validExec = async () => ({ exitCode: 0, output: '' })
let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'skill-lint-glossary-'))
  await mkdir(join(root, 'skills', 'demo'), { recursive: true })
  await writeFile(join(root, 'skills', 'demo', 'SKILL.md'), 'The harness runs each skill.\n')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/**
 * The prose subjects a lint of the temporary repo's skills finds.
 *
 * @returns Each prose finding's subject.
 */
async function proseSubjects(): Promise<string[]> {
  const { findings } = await lintSkills(join(root, 'skills'), validExec)
  return findings
    .filter((finding) => finding.rule.startsWith('unslop-'))
    .map((finding) => finding.subject)
}

describe('lintSkills', () => {
  it('flags a metaphor noun when the repo has no glossary', async () => {
    expect(await proseSubjects()).toEqual(['harness'])
  })

  it('exempts a term the GLOSSARY.md beside the skills folder defines', async () => {
    await writeFile(join(root, 'GLOSSARY.md'), '**Harness**:\nThe program that runs an agent.\n')
    expect(await proseSubjects()).toEqual([])
  })
})
