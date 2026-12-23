import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { loadCondition } from '../src/load-condition.ts'
import { writeFiles } from './git-repo.ts'
import { CONDITIONS } from './harness-fixtures.ts'

let root = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'evals-load-condition-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('loadCondition', () => {
  it('reads an empty folder as the condition with no skills and no instructions', async () => {
    const empty = join(root, 'no-skills')
    await mkdir(empty)
    expect(await loadCondition(empty)).toMatchObject({
      name: 'no-skills',
      skills: [],
      instructions: '',
    })
  })

  it('counts the words of its skills’ Markdown, references included and scripts not', async () => {
    const dir = join(root, 'worded')
    await writeFiles(dir, {
      'AGENTS.md': 'Instructions are no skill.\n',
      'skills/one/SKILL.md': '---\nname: one\n---\n\nTwo  words.\n',
      'skills/one/references/deep/more.md': 'Three more words',
      'skills/one/scripts/run.sh': 'echo not counted\n',
      'skills/two/SKILL.md': '',
    })
    expect((await loadCondition(dir)).words).toBe(9)
  })

  it('rejects a folder that does not exist', async () => {
    await expect(loadCondition(join(CONDITIONS, 'nowhere'))).rejects.toMatchObject({
      reason: 'bad-condition',
    })
  })
})
