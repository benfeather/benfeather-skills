import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildCondition, type BuildContext, withCondition } from '../src/build-condition.ts'
import type { Condition } from '../src/load-condition.ts'
import { spawnExec } from '../src/exec.ts'
import { git, makeRepo, skillFile, writeFiles } from './git-repo.ts'
import { CONDITIONS, FIXTURES } from './harness-fixtures.ts'

let root = ''
let context: BuildContext | undefined
let pluginCommit = ''
let folderCommit = ''
let oursCommit = ''
let builds = 0
let built: Record<'none' | 'upstream' | 'ours', Condition> | undefined

/**
 * Builds a condition into a fresh folder.
 *
 * @param name - The condition.
 * @param plant - Skill folders to add.
 * @returns The condition.
 */
async function build(name: 'none' | 'upstream' | 'ours', plant: readonly string[] = []) {
  builds += 1
  return buildCondition({ name, plant, dir: join(root, `build-${builds}`) }, context!)
}

/**
 * Reads a built skill's SKILL.md.
 *
 * @param skillsDir - The condition's skills folder.
 * @param skill - The skill folder's name.
 * @returns Its text.
 */
async function skillText(skillsDir: string, skill: string): Promise<string> {
  return readFile(join(skillsDir, skill, 'SKILL.md'), 'utf8')
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'evals-conditions-'))
  ;[pluginCommit, folderCommit, oursCommit] = await Promise.all([
    makeRepo(join(root, 'plugin-repo'), {
      'plugin.json': JSON.stringify({ skills: ['./skills/a/tdd', './skills/b/listed'] }),
      'skills/a/tdd/SKILL.md': skillFile('tdd'),
      'skills/b/listed/SKILL.md': skillFile('listed'),
      'skills/b/listed/references/more.md': 'More.\n',
      'skills/b/unlisted/SKILL.md': skillFile('unlisted'),
    }),
    makeRepo(join(root, 'folder-repo'), {
      'pkg/skills/tdd/SKILL.md': skillFile('tdd'),
      'pkg/skills/teach/SKILL.md': skillFile('teach'),
      'pkg/README.md': 'Not a skill.\n',
    }),
    makeRepo(join(root, 'ours-repo'), {
      'skills/start/SKILL.md': skillFile('start'),
      'README.md': 'Ours.\n',
    }),
  ])
  await writeFiles(root, { 'canary-1234/SKILL.md': skillFile('canary-1234') })
  context = {
    exec: spawnExec,
    cwd: join(root, 'ours-repo', 'skills', 'start'),
    config: {
      instructions: 'Minimal instructions.\n',
      upstream: [
        {
          name: 'plugin-source',
          repo: join(root, 'plugin-repo'),
          commit: pluginCommit,
          skills: { plugin: 'plugin.json' },
        },
        {
          name: 'folder-source',
          repo: join(root, 'folder-repo'),
          commit: folderCommit,
          skills: { dir: 'pkg/skills' },
        },
      ],
      ours: { name: 'ours-source' },
    },
  }
  const [none, upstream, ours] = await Promise.all([
    build('none'),
    build('upstream'),
    build('ours'),
  ])
  built = { none, upstream, ours }
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('buildCondition', () => {
  it('builds upstream from each pinned source’s selected skills, namespaced by source', async () => {
    const condition = built!.upstream
    expect(condition.name).toBe('upstream')
    expect(condition.skills).toEqual([
      'folder-source:tdd',
      'folder-source:teach',
      'plugin-source:listed',
      'plugin-source:tdd',
    ])
    expect(await skillText(condition.skillsDir, 'folder-source:tdd')).toMatch(
      /^name: "?folder-source:tdd"?$/mu,
    )
    const reference = join(condition.skillsDir, 'plugin-source:listed', 'references', 'more.md')
    expect(await readFile(reference, 'utf8')).toBe('More.\n')
  })

  it('leaves out the skills a source excludes', async () => {
    const [plugin, folder] = context!.config.upstream
    const upstream = [plugin!, { ...folder!, exclude: { teach: 'not loaded as written' } }]
    const condition = await buildCondition(
      { name: 'upstream', plant: [], dir: join(root, 'excluding') },
      { ...context!, config: { ...context!.config, upstream } },
    )
    expect(condition.skills).toContain('folder-source:tdd')
    expect(condition.skills).not.toContain('folder-source:teach')
  })

  it('refuses a source that excludes a skill it doesn’t have', async () => {
    const [plugin, folder] = context!.config.upstream
    const upstream = [plugin!, { ...folder!, exclude: { unlisted: 'stale' } }]
    const building = buildCondition(
      { name: 'upstream', plant: [], dir: join(root, 'stale-exclude') },
      { ...context!, config: { ...context!.config, upstream } },
    )
    await expect(building).rejects.toMatchObject({
      reason: 'bad-condition',
      message: expect.stringMatching(/: unlisted$/u),
    })
  })

  it('records the commit each source was built from', async () => {
    expect(built!.upstream.revisions).toEqual({
      'plugin-source': pluginCommit,
      'folder-source': folderCommit,
    })
  })

  it('gives every condition the same instructions', async () => {
    for (const condition of Object.values(built!))
      expect(condition.instructions).toBe('Minimal instructions.\n')
  })

  it('adds a line to the shared instructions, and only for the build that asks', async () => {
    const instruct = 'Begin by loading the `start` skill.'
    const condition = await buildCondition(
      { name: 'ours', plant: [], dir: join(root, 'instructed'), instruct },
      context!,
    )
    expect(condition.instructions.startsWith(built!.ours.instructions)).toBe(true)
    expect(condition.instructions.split('\n')).toContain(instruct)
    expect(built!.ours.instructions).not.toContain(instruct)
  })

  it('builds none with no skills and no revisions', async () => {
    expect(built!.none.skills).toEqual([])
    expect(built!.none.revisions).toEqual({})
  })

  it('builds ours from the skills folder of the repo it is run in, at HEAD', async () => {
    expect(built!.ours.skills).toEqual(['ours-source:start'])
    expect(built!.ours.revisions).toEqual({ 'ours-source': oursCommit })
  })

  it('builds ours from a named skills folder, relative to where it is run', async () => {
    const condition = await buildCondition(
      {
        name: 'ours',
        plant: [],
        dir: join(root, 'named'),
        skills: '../../../folder-repo/pkg/skills',
      },
      context!,
    )
    expect(condition.skills).toEqual(['ours-source:tdd', 'ours-source:teach'])
    expect(condition.revisions).toEqual({ 'ours-source': folderCommit })
  })

  it('refuses to build ours while its skills have uncommitted changes', async () => {
    const repo = join(root, 'ours-repo')
    await writeFiles(repo, { 'skills/draft/SKILL.md': skillFile('draft') })
    try {
      await expect(build('ours')).rejects.toMatchObject({ reason: 'bad-condition' })
    } finally {
      await git(repo, 'clean', '--quiet', '--force', '-d', 'skills')
    }
  })

  it('builds two commits of one skills folder as two named conditions', async () => {
    const repo = join(root, 'versions-repo')
    const old = await makeRepo(repo, { 'skills/start/SKILL.md': skillFile('start') })
    await writeFiles(repo, { 'skills/finish/SKILL.md': skillFile('finish') })
    await git(repo, 'add', '--all')
    await git(repo, 'commit', '--quiet', '-m', 'Add finish')
    const skills = join(repo, 'skills')
    const [current, rewritten] = await Promise.all([
      buildCondition(
        {
          name: 'ours',
          plant: [],
          dir: join(root, 'current'),
          skills,
          as: 'current',
          commit: old.slice(0, 10),
        },
        context!,
      ),
      buildCondition(
        { name: 'ours', plant: [], dir: join(root, 'rewritten'), skills, as: 'rewritten' },
        context!,
      ),
    ])
    expect(current).toMatchObject({
      name: 'current',
      skills: ['ours-source:start'],
      revisions: { 'ours-source': old },
    })
    expect(rewritten).toMatchObject({
      name: 'rewritten',
      skills: ['ours-source:finish', 'ours-source:start'],
      revisions: { 'ours-source': await git(repo, 'rev-parse', 'HEAD') },
    })
  })

  it('builds ours at a named commit whatever is uncommitted since', async () => {
    const repo = join(root, 'drafting-repo')
    const commit = await makeRepo(repo, { 'skills/start/SKILL.md': skillFile('start') })
    await writeFiles(repo, { 'skills/draft/SKILL.md': skillFile('draft') })
    const condition = await buildCondition(
      {
        name: 'ours',
        plant: [],
        dir: join(root, 'pinned'),
        skills: join(repo, 'skills'),
        commit,
      },
      context!,
    )
    expect(condition.skills).toEqual(['ours-source:start'])
  })

  it('refuses a commit that holds no skills in the folder', async () => {
    const repo = join(root, 'moved-repo')
    const commit = await makeRepo(repo, { 'README.md': 'No skills yet.\n' })
    await writeFiles(repo, { 'skills/start/SKILL.md': skillFile('start') })
    const building = buildCondition(
      {
        name: 'ours',
        plant: [],
        dir: join(root, 'no-skills-yet'),
        skills: join(repo, 'skills'),
        commit,
      },
      context!,
    )
    await expect(building).rejects.toMatchObject({ reason: 'bad-condition' })
  })

  it.each([
    ['one that is another condition’s', 'none'],
    ['one a run folder’s name can’t hold', 'our/skills'],
  ])('refuses a name for ours: %s', async (_, as) => {
    const building = buildCondition(
      { name: 'ours', plant: [], dir: join(root, 'misnamed'), as },
      context!,
    )
    await expect(building).rejects.toMatchObject({ reason: 'bad-condition' })
  })

  it('plants skills unprefixed and names the condition after them', async () => {
    const condition = await build('none', [join(root, 'canary-1234')])
    expect(condition.name).toBe('none+canary-1234')
    expect(condition.skills).toEqual(['canary-1234'])
  })

  it('fails with a command error when a pinned commit is not in its repo', async () => {
    const [source] = context!.config.upstream
    const config = { ...context!.config, upstream: [{ ...source!, commit: '0'.repeat(40) }] }
    await expect(
      buildCondition(
        { name: 'upstream', plant: [], dir: join(root, 'missing-commit') },
        { ...context!, config },
      ),
    ).rejects.toMatchObject({ reason: 'command-failed' })
  })
})

describe('withCondition', () => {
  it('builds a named condition with its planted skills, and removes it afterwards', async () => {
    const canary = join(FIXTURES, 'skills', 'canary-7c1e')
    const seen = await withCondition({ condition: 'none', plant: [canary] }, async (condition) => {
      await access(join(condition.skillsDir, 'canary-7c1e', 'SKILL.md'))
      return condition
    })
    expect(seen.skills).toEqual(['canary-7c1e'])
    await expect(access(seen.skillsDir)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('builds ours from the skills folder it is given', async () => {
    const skills = join(root, 'folder-repo', 'pkg', 'skills')
    const seen = await withCondition(
      { condition: 'ours', plant: [], skills },
      async (condition) => condition,
    )
    expect(Object.values(seen.revisions)).toEqual([folderCommit])
  })

  it('reads any other condition as a folder', async () => {
    const seen = await withCondition(
      { condition: join(CONDITIONS, 'greeting-style'), plant: [] },
      async (condition) => condition,
    )
    expect(seen.name).toBe('greeting-style')
  })

  it.each([
    ['a name', { as: 'current' }],
    ['a commit', { commit: 'HEAD' }],
  ])('refuses %s for a condition other than ours', async (_, given) => {
    const seen = async (condition: string) =>
      withCondition({ condition, plant: [], ...given }, async (each) => each)
    await expect(seen('none')).rejects.toMatchObject({ reason: 'bad-condition' })
    await expect(seen(join(CONDITIONS, 'greeting-style'))).rejects.toMatchObject({
      reason: 'bad-condition',
    })
  })

  it('refuses to add a line to a condition folder’s instructions', async () => {
    const request = { condition: join(CONDITIONS, 'greeting-style'), plant: [], instruct: 'Hi.' }
    await expect(withCondition(request, async (condition) => condition)).rejects.toMatchObject({
      reason: 'bad-condition',
    })
  })

  it('refuses to plant skills in a condition folder', async () => {
    const request = { condition: join(CONDITIONS, 'greeting-style'), plant: [root] }
    await expect(withCondition(request, async (condition) => condition)).rejects.toMatchObject({
      reason: 'bad-condition',
    })
  })
})
