import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'

import { listSkillDirs } from '../src/list-skill-dirs.ts'
import { loadSkill } from '../src/load-skill.ts'

let root = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'skill-lint-'))
  const skill = join(root, 'demo')
  await mkdir(join(skill, 'references'), { recursive: true })
  await mkdir(join(root, '.hidden'))
  await writeFile(join(root, 'README.md'), '# Not a skill\n')
  await writeFile(join(skill, 'SKILL.md'), '---\nname: demo\n---\n')
  await writeFile(join(skill, 'references', 'guide.md'), '# Guide\n')
  await writeFile(join(skill, 'references', 'data.json'), '{}')
  await writeFile(join(skill, '.DS_Store'), '')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('loadSkill', () => {
  it('lists every file outside a git repository by its POSIX path, skipping OS litter, and reads the Markdown', async () => {
    const skill = await loadSkill(join(root, 'demo'), spawnExec)
    expect(skill.folder).toBe('demo')
    expect(skill.files).toEqual(['SKILL.md', 'references/data.json', 'references/guide.md'])
    expect([...skill.markdown.keys()]).toEqual(['SKILL.md', 'references/guide.md'])
    expect(skill.frontmatter.name).toBe('demo')
  })

  it('fails with git-failed when git breaks inside a repository', async () => {
    const brokenGit = async () => ({ exitCode: 128, output: 'fatal: index file corrupt' })
    await expect(loadSkill(join(root, 'demo'), brokenGit)).rejects.toMatchObject({
      reason: 'git-failed',
    })
  })
})

describe('listSkillDirs', () => {
  it('lists visible folders only', async () => {
    expect(await listSkillDirs(root)).toEqual([join(root, 'demo')])
  })
})
