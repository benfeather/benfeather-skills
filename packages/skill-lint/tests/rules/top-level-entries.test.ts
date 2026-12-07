import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { spawnExec } from '../../src/exec.ts'
import { loadSkill } from '../../src/load-skill.ts'
import { topLevelEntries } from '../../src/rules/top-level-entries.ts'
import { loadFixture, skillOf } from '../fixtures.ts'

describe('topLevelEntries', () => {
  it('flags stray files, stray folders and agent files other than the Codex policy', async () => {
    const findings = topLevelEntries(await loadFixture('top-level-entries', 'stray-entries'))
    expect(findings.map((finding) => finding.subject).toSorted()).toEqual([
      'agents/helper.yaml',
      'notes.md',
      'templates/release.md',
    ])
  })

  it('flags a file named after an allowed folder', () => {
    expect(topLevelEntries(skillOf({ 'SKILL.md': '', scripts: '' }))).toHaveLength(1)
  })
})

describe('topLevelEntries in a git repository', () => {
  let root = ''

  /**
   * Runs git in the temporary repository.
   *
   * @param args - The git arguments.
   */
  async function git(...args: string[]): Promise<void> {
    const { exitCode, output } = await spawnExec(['git', '-C', root, ...args])
    if (exitCode !== 0) throw new Error(output)
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'skill-lint-git-'))
    const skill = join(root, 'demo')
    const cache = join(skill, '.ruff_cache')
    await mkdir(join(cache, '0.9.0'), { recursive: true })
    await writeFile(join(root, '.gitignore'), '*.log\n')
    await writeFile(join(skill, 'SKILL.md'), '')
    await writeFile(join(skill, 'debug.log'), '')
    await writeFile(join(skill, 'notes.md'), '')
    await writeFile(join(skill, 'draft.md'), '')
    // Ruff's cache ignores itself, so no .gitignore above it names the folder.
    await writeFile(join(cache, '.gitignore'), '*\n')
    await writeFile(join(cache, '0.9.0', 'cache'), '')
    await git('init', '--quiet')
    await git('add', 'demo/SKILL.md', 'demo/notes.md')
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('skips what git ignores and still flags tracked and untracked strays', async () => {
    const findings = topLevelEntries(await loadSkill(join(root, 'demo'), spawnExec))
    expect(findings.map((finding) => finding.subject).toSorted()).toEqual(['draft.md', 'notes.md'])
  })
})
